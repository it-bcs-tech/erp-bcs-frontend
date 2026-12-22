import type { PageServerLoad, Actions } from './$types';
import sql from '$lib/server/db';
import { fail } from '@sveltejs/kit';

export const load: PageServerLoad = async ({ url }) => {
	const dirFilter = url.searchParams.get('dir') || '';
	const divFilter = url.searchParams.get('div') || '';
	const deptFilter = url.searchParams.get('dept') || '';
	const searchQuery = url.searchParams.get('search') || '';

	try {
		// 1. Ambil Master Data Struktur (Direktorat, Divisi, Departemen)
		const directorates = await sql`
			SELECT dir_code, dir_name FROM master.m_directorat WHERE active = '1' OR active = 'Y' ORDER BY dir_name ASC
		`;

		const divisions = await sql`
			SELECT div_code, div_name, dir_code FROM master.m_division WHERE active = '1' OR active = 'Y' ORDER BY div_name ASC
		`;

		const departments = await sql`
			SELECT dept_code, dept_name, div_code 
			FROM master.m_dept 
			WHERE (app IS NULL OR app != 'finance_system')
			  AND (active = '1' OR active = 'Y') 
			ORDER BY dept_name ASC
		`;

		const titles = await sql`
			SELECT title_code, title FROM master.m_title ORDER BY title ASC
		`;

		// 2. Ambil Semua Pemetaan Atasan-Bawahan (termasuk cc_atasan & cc untuk scope Cost Sales)
		const supervisorMappings = await sql`
			SELECT id, title_atasan, cc_atasan, title_bawahan, cc, approver, status 
			FROM master.m_atasan
			WHERE status IN ('0', '1', 'Y') OR status IS NULL
		`;

		const norm = (v: unknown) => (v ?? '').toString().trim();

		type RawAtasanMapping = {
			title_atasan: string;
			cc_atasan: string | null;
			cc_bawahan: string | null;
			status: string | null;
		};

		// Map title_bawahan -> list of mapping rows (scoped + legacy)
		const mappingsByBawahan = new Map<string, RawAtasanMapping[]>();
		supervisorMappings.forEach((m: any) => {
			const titleBawahan = norm(m.title_bawahan);
			const titleAtasan = norm(m.title_atasan);
			if (titleBawahan && titleAtasan) {
				const existing = mappingsByBawahan.get(titleBawahan) || [];
				existing.push({
					title_atasan: titleAtasan,
					cc_atasan: norm(m.cc_atasan) || null,
					cc_bawahan: norm(m.cc) || null,
					status: norm(m.status) || null
				});
				mappingsByBawahan.set(titleBawahan, existing);
			}
		});

		function resolveAtasanForEmployee(titleCode: string, costSalesId: string | null | undefined) {
			const empTitle = norm(titleCode);
			const empCc = norm(costSalesId);
			const candidates = mappingsByBawahan.get(empTitle) || [];

			// Prioritaskan baris m_atasan yang scoped ke cost_sales_id karyawan (prefer status = '1')
			const scoped = empCc ? candidates.filter((m) => m.cc_bawahan === empCc) : [];
			let effective: RawAtasanMapping[];
			let hasScopedAtasan = false;

			if (scoped.length > 0) {
				hasScopedAtasan = true;
				const activeScoped = scoped.filter((m) => m.status === '1');
				effective = activeScoped.length > 0 ? activeScoped : scoped;
			} else {
				// Fallback ke baris legacy (cc IS NULL OR cc = '')
				const unscoped = candidates.filter((m) => !m.cc_bawahan);
				const activeUnscoped = unscoped.filter((m) => m.status === '1');
				effective = activeUnscoped.length > 0 ? activeUnscoped : unscoped;
			}

			const seen = new Set<string>();
			const atasanMappings: Array<{ title_atasan: string; cc_atasan: string | null }> = [];
			const atasanTitleCodes: string[] = [];

			for (const m of effective) {
				const key = `${m.title_atasan}::${m.cc_atasan || ''}`;
				if (!seen.has(key)) {
					seen.add(key);
					atasanMappings.push({
						title_atasan: m.title_atasan,
						cc_atasan: m.cc_atasan
					});
					if (!atasanTitleCodes.includes(m.title_atasan)) {
						atasanTitleCodes.push(m.title_atasan);
					}
				}
			}

			return { atasanMappings, atasanTitleCodes, hasScopedAtasan };
		}

		// 3. Ambil Karyawan Aktif
		let filterCondition = sql`WHERE k.aktif = 'Y'`;

		if (dirFilter) {
			filterCondition = sql`${filterCondition} AND k.dir_id = ${dirFilter}`;
		}
		if (divFilter) {
			filterCondition = sql`${filterCondition} AND k.div_id = ${divFilter}`;
		}
		if (deptFilter) {
			filterCondition = sql`${filterCondition} AND k.dept_id = ${deptFilter}`;
		}
		if (searchQuery) {
			const searchPattern = `%${searchQuery}%`;
			filterCondition = sql`${filterCondition} AND (k.nama_karyawan ILIKE ${searchPattern} OR k.payroll_id ILIKE ${searchPattern} OR t.title ILIKE ${searchPattern} OR cs.cost_sales ILIKE ${searchPattern})`;
		}

		const employees = await sql`
			SELECT 
				k.id,
				k.payroll_id,
				k.nama_karyawan,
				k.title as title_code,
				COALESCE(t.title, k.title) as title_name,
				k.cost_sales_id,
				COALESCE(cs.cost_sales, '') as cost_sales_name,
				k.dept_id,
				d.dept_name,
				k.div_id,
				dv.div_name,
				k.dir_id,
				dr.dir_name,
				k.foto,
				k.email,
				k.telp1
			FROM master.m_karyawan k
			LEFT JOIN master.m_title t ON t.title_code = k.title
			LEFT JOIN master.m_cost_sales cs ON cs.cost_sales_code = k.cost_sales_id
			LEFT JOIN master.m_dept d ON d.dept_code = k.dept_id
			LEFT JOIN master.m_division dv ON dv.div_code = k.div_id
			LEFT JOIN master.m_directorat dr ON dr.dir_code = k.dir_id
			${filterCondition}
			ORDER BY k.nama_karyawan ASC
			LIMIT 1500
		`;

		// Helper untuk menentukan tier level jabatan secara presisi
		function getTierLevel(titleName: string, titleCode: string): number {
			const upper = (titleName || '').toUpperCase();
			// Tier 1: Direktur Utama / President Director
			if (upper.includes('PRESIDENT DIRECTOR') || upper.includes('DIRUT') || titleCode === 'JB_363') return 1;
			
			// Tier 2: Direktur Bagian (BOD)
			if ((upper.includes('DIRECTOR') || upper.includes('DIREKTUR')) && !upper.includes('GENERAL MANAGER') && !upper.includes(' GM')) return 2;
			
			// Tier 3: General Manager (GM)
			if (upper.includes('GENERAL MANAGER') || upper.includes(' GM')) return 3;
			
			// Tier 4: Manager, Head of Dept, Chief
			if (upper.includes('MANAGER') || upper.includes('HEAD') || upper.includes('CHIEF') || upper.includes('ACT. MANAGER')) return 4;
			
			// Tier 5: Supervisor, Foreman, Coordinator, Leader, Danru
			if (upper.includes('SUPERVISOR') || upper.includes('SPV') || upper.includes('FOREMAN') || upper.includes('COORDINATOR') || upper.includes('LEADER') || upper.includes('DANRU')) return 5;
			
			// Tier 6: Staff, Officer, Operator, Driver, Helper, Mechanic, dll.
			return 6;
		}

		// Transform karyawan dengan atasan_titles, atasan_mappings (cost_sales-aware) & tier level
		const employeesWithAtasan = employees.map((emp: any) => {
			const { atasanMappings, atasanTitleCodes, hasScopedAtasan } = resolveAtasanForEmployee(
				emp.title_code,
				emp.cost_sales_id
			);
			const tier = getTierLevel(emp.title_name, emp.title_code);
			return {
				...emp,
				tier,
				atasan_title_codes: atasanTitleCodes,
				atasan_mappings: atasanMappings,
				has_scoped_atasan: hasScopedAtasan
			};
		});

		return {
			dirFilter,
			divFilter,
			deptFilter,
			searchQuery,
			directorates,
			divisions,
			departments,
			titles,
			employees: employeesWithAtasan,
			supervisorMappings,
			dataSource: 'direct-db'
		};
	} catch (err: any) {
		console.error('❌ [HRD Org Chart] Error loading data:', err?.message);
		return {
			dirFilter: '',
			divFilter: '',
			deptFilter: '',
			searchQuery: '',
			directorates: [],
			divisions: [],
			departments: [],
			titles: [],
			employees: [],
			supervisorMappings: [],
			dataSource: 'direct-db'
		};
	}
};

export const actions: Actions = {
	updateSupervisor: async ({ request }) => {
		const formData = await request.formData();
		const titleBawahan = formData.get('title_bawahan')?.toString()?.trim();
		const titleAtasan = formData.get('title_atasan')?.toString()?.trim();
		const ccBawahan = formData.get('cc_bawahan')?.toString()?.trim() || null;
		const ccAtasan = formData.get('cc_atasan')?.toString()?.trim() || null;

		if (!titleBawahan || !titleAtasan) {
			return fail(400, { message: 'Title atasan dan bawahan wajib diisi' });
		}

		try {
			// Periksa apakah relasi m_atasan sudah ada (termasuk scope cost_sales)
			const existing = await sql`
				SELECT id FROM master.m_atasan 
				WHERE title_bawahan = ${titleBawahan}
				  AND title_atasan = ${titleAtasan}
				  AND COALESCE(TRIM(cc), '') = ${ccBawahan || ''}
				  AND COALESCE(TRIM(cc_atasan), '') = ${ccAtasan || ''}
			`;

			if (existing.length === 0) {
				await sql`
					INSERT INTO master.m_atasan (title_atasan, cc_atasan, title_bawahan, cc, status, create_date)
					VALUES (${titleAtasan}, ${ccAtasan}, ${titleBawahan}, ${ccBawahan}, '1', NOW())
				`;
			}

			return { success: true, message: 'Berhasil mengaitkan hirarki atasan' };
		} catch (err: any) {
			console.error('❌ Error updating supervisor mapping:', err?.message);
			return fail(500, { message: 'Gagal memperbarui hirarki atasan' });
		}
	}
};
