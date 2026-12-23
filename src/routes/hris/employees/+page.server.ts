import type { PageServerLoad, Actions } from './$types';
import { fail } from '@sveltejs/kit';
import { apiFetch } from '$lib/utils/api';
import { logError } from '$lib/utils/logger';
import sql from '$lib/server/db';
import { 
	getEmployeeMasterLookups, 
	updateEmployeeRecord, 
	createEmployeeRecord,
	type UpdateEmployeeData,
	type CreateEmployeeData,
	type SubordinateTarget
} from '$lib/server/hris/employeeService';

type EmployeeStatusFilter = 'Active' | 'Inactive' | 'All';

function normalizeStatusFilter(raw: string | null): EmployeeStatusFilter {
	const value = (raw || '').trim().toLowerCase();
	if (value === 'inactive') return 'Inactive';
	if (value === 'all') return 'All';
	return 'Active';
}

function extractNumericId(e: any): number {
	const candidates = [e?.rawId, e?.dbId, e?.id];
	for (const raw of candidates) {
		if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
			return raw;
		}
		if (typeof raw === 'string' && raw.trim() !== '') {
			const digits = raw.replace(/[^0-9]/g, '');
			const num = digits ? Number(digits) : 0;
			if (Number.isFinite(num) && num > 0) return num;
		}
	}
	return 0;
}

function resolveEmployeeStatus(e: { aktif?: unknown; status?: unknown }): 'Active' | 'Inactive' {
	if (e.aktif !== undefined && e.aktif !== null && String(e.aktif).trim() !== '') {
		return String(e.aktif).trim().toUpperCase() === 'Y' ? 'Active' : 'Inactive';
	}
	return String(e.status || '').trim().toLowerCase() === 'active' ? 'Active' : 'Inactive';
}

export const load: PageServerLoad = async ({ cookies, url }) => {
	const authToken = cookies.get('auth_token');
	
	const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
	const perPage = 10;
	const searchQuery = (url.searchParams.get('search') || '').trim();
	const directorateFilter = url.searchParams.get('directorate') || url.searchParams.get('department') || 'All';
	const statusFilter = normalizeStatusFilter(url.searchParams.get('status'));
	const filters = {
		search: searchQuery,
		directorate: directorateFilter,
		status: statusFilter
	};

	// 1. Ambil master data lookups (jabatan, divisi, departemen)
	const lookups = await getEmployeeMasterLookups();
	const directorates = lookups.divisions.length > 0 
		? lookups.divisions.map(d => ({ dir_code: d.code, dir_name: d.name }))
		: [
			{ dir_code: 'DV_41', dir_name: 'OPERATION' },
			{ dir_code: 'DV_36', dir_name: 'FINANCE' },
			{ dir_code: 'DV_37', dir_name: 'HUMAN CAPITAL & DEVELOPMENT' },
			{ dir_code: 'DV_35', dir_name: 'COMMERCIAL AND OPERATIONS' }
		];

	// 2. Coba ambil data dari API Laravel terlebih dahulu (jika ada)
	try {
		const apiParams = new URLSearchParams();
		apiParams.set('page', page.toString());
		apiParams.set('per_page', perPage.toString());
		apiParams.set('status', statusFilter);
		if (searchQuery) apiParams.set('search', searchQuery);
		if (directorateFilter && directorateFilter !== 'All') apiParams.set('directorate', directorateFilter);

		const response = await apiFetch<any>(
			`/api/v1/hris/employees?${apiParams.toString()}`,
			{},
			authToken
		);

		const rawList = Array.isArray(response?.data)
			? response.data
			: Array.isArray(response?.data?.employees)
				? response.data.employees
				: null;

		if (response && response.status === 'success' && rawList !== null) {
			const total = response.meta?.total ?? rawList.length;
			const paginatedEmployees: any[] = response.meta
				? rawList
				: rawList.slice((page - 1) * perPage, page * perPage);

			if (paginatedEmployees.length > 0) {
				// Pengayaan data karyawan Laravel dari master.m_karyawan agar seluruh field form & detail lengkap
				// Prioritas strict by numeric ID agar karyawan re-hire dengan nama sama tidak saling menimpa
				const empNumIds: number[] = Array.from(
					new Set<number>(
						paginatedEmployees
							.map((e: any) => extractNumericId(e))
							.filter((id: number) => id > 0)
					)
				);
				const fallbackPayrollIds: string[] = Array.from(
					new Set<string>(
						paginatedEmployees
							.filter((e: any) => extractNumericId(e) <= 0)
							.map((e: any) => String(e.payroll_id || e.payrollId || e.nik || '').trim())
							.filter((p: string) => Boolean(p && !p.startsWith('EMP-')))
					)
				);
				const fallbackEmpNames: string[] = Array.from(
					new Set<string>(
						paginatedEmployees
							.filter((e: any) => extractNumericId(e) <= 0)
							.map((e: any) => String(e.name || e.nama_karyawan || '').trim())
							.filter(Boolean)
					)
				);

				if (empNumIds.length > 0 || fallbackPayrollIds.length > 0 || fallbackEmpNames.length > 0) {
					try {
						const dbRows = await sql`
							SELECT 
								k.id, k.payroll_id, k.nama_karyawan, k.title, k.div_id, k.dept_id, k.cost_sales_id, k.status, k.lokasi, k.aktif,
								k.tgl_masuk, k.no_ktp, k.no_npwp, k.tempat_lahir, k.tgl_lahir, k.jenis_kelamin,
								k.agama, k.marital_status, k.alamat_ktp, k.kota_ktp, k.pendidikan_terakhir, k.jurusan,
								t.title as job_title,
								d.dept_name,
								md.div_name,
								COALESCE(cs.cost_sales, '') as cost_sales_name,
								loc.loc_name as nama_lokasi,
								loc.city as kota_lokasi
							FROM master.m_karyawan k
							LEFT JOIN master.m_title t ON t.title_code = k.title
							LEFT JOIN master.m_dept d ON d.dept_code = k.dept_id
							LEFT JOIN master.m_division md ON md.div_code = k.div_id
							LEFT JOIN master.m_cost_sales cs ON cs.cost_sales_code = k.cost_sales_id
							LEFT JOIN master.m_lokasi loc ON loc.loc_code = k.lokasi
							WHERE (
								${empNumIds.length > 0 ? sql`k.id IN ${sql(empNumIds)}` : sql`1=0`}
								OR ${fallbackPayrollIds.length > 0 ? sql`k.payroll_id IN ${sql(fallbackPayrollIds)}` : sql`1=0`}
								OR ${fallbackEmpNames.length > 0 ? sql`k.nama_karyawan IN ${sql(fallbackEmpNames)}` : sql`1=0`}
							)
						`;

						const dbById = new Map<number, any>();
						for (const r of dbRows) {
							const rId = Number(r.id);
							if (rId > 0) dbById.set(rId, r);
						}

						paginatedEmployees.forEach((e: any) => {
							const numId = extractNumericId(e);
							const pId = String(e.payroll_id || e.payrollId || '').trim();
							const nameStr = String(e.name || e.nama_karyawan || '').trim().toLowerCase();

							let db: any;
							if (numId > 0) {
								db = dbById.get(numId);
							} else {
								db =
									(pId ? dbRows.find((r) => String(r.payroll_id || '').trim() === pId) : undefined) ||
									(nameStr
										? dbRows.find((r) => String(r.nama_karyawan || '').trim().toLowerCase() === nameStr)
										: undefined);
							}

							if (db) {
								e.rawId = db.id;
								e.dbId = db.id;
								e.id = `EMP-${String(db.id).padStart(3, '0')}`;
								e.payroll_id = db.payroll_id;
								e.payrollId = db.payroll_id;
								e.name = db.nama_karyawan;
								e.nama_karyawan = db.nama_karyawan;
								e.title = db.title;
								e.title_code = db.title;
								e.job_title = db.job_title || db.title || e.role;
								e.role = db.job_title || db.title || e.role || 'Staff';
								e.div_id = db.div_id;
								e.div_name = db.div_name;
								e.directorate = db.div_name || e.directorate || 'Operations';
								e.dept_id = db.dept_id;
								e.dept_name = db.dept_name;
								e.department = db.dept_name || e.department || 'General';
								e.cost_sales_id = db.cost_sales_id || null;
								e.costSalesId = db.cost_sales_id || '';
								e.costSalesName = db.cost_sales_name || '';
								e.status = db.aktif === 'Y' ? 'Active' : 'Inactive';
								e.status_karyawan = db.status || e.status_karyawan || 'PERMANENT';
								e.aktif = db.aktif === 'Y' ? 'Y' : 'N';
								e.lokasi = db.lokasi || 'LOC_027';
								e.location = db.nama_lokasi ? `${db.nama_lokasi}${db.kota_lokasi ? ' (' + db.kota_lokasi + ')' : ''}` : (db.lokasi || 'Head Office Cilegon');
								e.nama_lokasi = db.nama_lokasi || db.lokasi || 'HEAD OFFICE';
								e.tgl_masuk = db.tgl_masuk;
								e.no_ktp = db.no_ktp;
								e.nik = db.no_ktp;
								e.no_npwp = db.no_npwp;
								e.npwp = db.no_npwp;
								e.tempat_lahir = db.tempat_lahir;
								e.birthPlace = db.tempat_lahir;
								e.tgl_lahir = db.tgl_lahir;
								e.jenis_kelamin = db.jenis_kelamin;
								e.gender = db.jenis_kelamin;
								e.agama = db.agama;
								e.religion = db.agama;
								e.marital_status = db.marital_status;
								e.maritalStatus = db.marital_status;
								e.alamat_ktp = db.alamat_ktp;
								e.address = db.alamat_ktp;
								e.kota_ktp = db.kota_ktp;
								e.city = db.kota_ktp;
								e.pendidikan_terakhir = db.pendidikan_terakhir;
								e.education = db.pendidikan_terakhir;
								e.jurusan = db.jurusan;
								e.major = db.jurusan;
							}
						});
					} catch (enrichErr) {
						console.warn('[HRIS Employees] Failed to enrich Laravel list from PostgreSQL:', enrichErr);
					}
				}

				paginatedEmployees.forEach((e: any) => {
					const normalizedStatus = resolveEmployeeStatus(e);
					e.status = normalizedStatus;
					e.aktif = normalizedStatus === 'Active' ? 'Y' : 'N';
				});
			}

			return {
				employees: paginatedEmployees,
				directorates: response.data?.directorates || directorates,
				activeDirectorate: directorateFilter,
				activeStatus: statusFilter,
				filters,
				titles: lookups.titles,
				divisions: lookups.divisions,
				departments: lookups.departments,
				costSales: lookups.costSales,
				supervisorMappings: lookups.supervisorMappings,
				activePersonnel: lookups.activePersonnel,
				locations: lookups.locations,
				nextPayrollId: lookups.nextPayrollId,
				meta: response.meta || {
					current_page: page,
					total: total,
					per_page: perPage
				},
				dataSource: 'laravel'
			};
		}
	} catch (err: any) {
		logError('HRIS_EMPLOYEES_API_ERROR', 'Laravel API unreachable/error, falling back to PostgreSQL', err?.message);
	}

	// 3. Fallback PostgreSQL Langsung (Direct Database 100% Riil & Cepat)
	try {
		const statusCondition =
			statusFilter === 'Active'
				? sql`k.aktif = 'Y'`
				: statusFilter === 'Inactive'
					? sql`k.aktif = 'N'`
					: sql`TRUE`;

		const countResult = await sql`
			SELECT COUNT(*)::int as total
			FROM master.m_karyawan k
			LEFT JOIN master.m_title t ON t.title_code = k.title
			LEFT JOIN master.m_dept d ON d.dept_code = k.dept_id
			LEFT JOIN master.m_division md ON md.div_code = k.div_id
			WHERE ${statusCondition}
				AND (
					${searchQuery} = ''
					OR k.nama_karyawan ILIKE ${'%' + searchQuery + '%'}
					OR k.payroll_id ILIKE ${'%' + searchQuery + '%'}
					OR k.telp1 ILIKE ${'%' + searchQuery + '%'}
					OR t.title ILIKE ${'%' + searchQuery + '%'}
				)
				AND (${directorateFilter} = 'All' OR k.div_id = ${directorateFilter} OR md.div_name ILIKE ${directorateFilter})
		`;
		const total = countResult[0]?.total || 0;

		const rows = await sql`
			SELECT 
				k.id,
				k.payroll_id,
				k.nama_karyawan as name,
				COALESCE(t.title, k.title, 'Staff') as role,
				COALESCE(d.dept_name, 'General') as department,
				COALESCE(md.div_name, 'Operations') as directorate,
				COALESCE(NULLIF(TRIM(k.email), ''), LOWER(REPLACE(k.nama_karyawan, ' ', '.')) || '@bcslabs.tech') as email,
				COALESCE(NULLIF(TRIM(k.telp1), ''), NULLIF(TRIM(k.telp2), ''), '-') as phone,
				CASE WHEN k.aktif = 'Y' THEN 'Active' ELSE 'Inactive' END as status,
				k.foto as avatar,
				k.title as title_code,
				k.div_id,
				k.dept_id,
				k.cost_sales_id,
				COALESCE(cs.cost_sales, '') as cost_sales_name,
				k.status as status_karyawan,
				k.lokasi,
				loc.loc_name as nama_lokasi,
				loc.city as kota_lokasi,
				k.aktif,
				k.no_ktp,
				k.no_npwp,
				k.tempat_lahir,
				k.tgl_lahir,
				k.jenis_kelamin,
				k.agama,
				k.marital_status,
				k.alamat_ktp,
				k.kota_ktp,
				k.pendidikan_terakhir,
				k.jurusan,
				k.tgl_masuk
			FROM master.m_karyawan k
			LEFT JOIN master.m_title t ON t.title_code = k.title
			LEFT JOIN master.m_dept d ON d.dept_code = k.dept_id
			LEFT JOIN master.m_division md ON md.div_code = k.div_id
			LEFT JOIN master.m_cost_sales cs ON cs.cost_sales_code = k.cost_sales_id
			LEFT JOIN master.m_lokasi loc ON loc.loc_code = k.lokasi
			WHERE ${statusCondition}
				AND (
					${searchQuery} = ''
					OR k.nama_karyawan ILIKE ${'%' + searchQuery + '%'}
					OR k.payroll_id ILIKE ${'%' + searchQuery + '%'}
					OR k.telp1 ILIKE ${'%' + searchQuery + '%'}
					OR t.title ILIKE ${'%' + searchQuery + '%'}
				)
				AND (${directorateFilter} = 'All' OR k.div_id = ${directorateFilter} OR md.div_name ILIKE ${directorateFilter})
			ORDER BY k.nama_karyawan ASC
			LIMIT ${perPage} OFFSET ${(page - 1) * perPage}
		`;

		const employees = rows.map((r: any) => ({
			id: `EMP-${String(r.id).padStart(3, '0')}`,
			rawId: r.id,
			dbId: r.id,
			payroll_id: r.payroll_id,
			payrollId: r.payroll_id,
			name: r.name,
			nama_karyawan: r.name,
			role: r.role,
			title: r.title_code,
			job_title: r.role,
			department: r.department,
			dept_id: r.dept_id,
			directorate: r.directorate,
			div_id: r.div_id,
			cost_sales_id: r.cost_sales_id || null,
			costSalesId: r.cost_sales_id || '',
			costSalesName: r.cost_sales_name || '',
			email: r.email,
			phone: r.phone,
			telp1: r.phone,
			status: r.aktif === 'Y' ? 'Active' : 'Inactive',
			aktif: r.aktif === 'Y' ? 'Y' : 'N',
			status_karyawan: r.status_karyawan || 'TETAP',
			lokasi: r.lokasi || 'LOC_027',
			location: r.nama_lokasi ? `${r.nama_lokasi}${r.kota_lokasi ? ' (' + r.kota_lokasi + ')' : ''}` : (r.lokasi || 'Head Office Cilegon'),
			nama_lokasi: r.nama_lokasi || r.lokasi || 'HEAD OFFICE',
			tgl_masuk: r.tgl_masuk,
			no_ktp: r.no_ktp,
			nik: r.no_ktp,
			no_npwp: r.no_npwp,
			npwp: r.no_npwp,
			tempat_lahir: r.tempat_lahir,
			birthPlace: r.tempat_lahir,
			tgl_lahir: r.tgl_lahir,
			jenis_kelamin: r.jenis_kelamin || 'L',
			gender: r.jenis_kelamin || 'L',
			agama: r.agama || 'ISLAM',
			religion: r.agama || 'ISLAM',
			marital_status: r.marital_status || 'TK-0',
			maritalStatus: r.marital_status || 'TK-0',
			alamat_ktp: r.alamat_ktp,
			address: r.alamat_ktp,
			kota_ktp: r.kota_ktp || 'Cilegon',
			city: r.kota_ktp || 'Cilegon',
			pendidikan_terakhir: r.pendidikan_terakhir || 'S1',
			education: r.pendidikan_terakhir || 'S1',
			jurusan: r.jurusan || '',
			major: r.jurusan || '',
			avatar: r.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(r.name || 'User')}&background=0D8ABC&color=fff`
		}));

		return {
			employees,
			directorates,
			activeDirectorate: directorateFilter,
			activeStatus: statusFilter,
			filters,
			titles: lookups.titles,
			divisions: lookups.divisions,
			departments: lookups.departments,
			costSales: lookups.costSales,
			supervisorMappings: lookups.supervisorMappings,
			activePersonnel: lookups.activePersonnel,
			locations: lookups.locations,
			nextPayrollId: lookups.nextPayrollId,
			meta: {
				current_page: page,
				total: total,
				per_page: perPage
			},
			dataSource: 'postgresql'
		};
	} catch (dbErr: any) {
		logError('HRIS_EMPLOYEES_DB_ERROR', 'Failed to fetch employees from PostgreSQL database', dbErr?.message);
		return {
			employees: [],
			directorates,
			activeDirectorate: directorateFilter,
			activeStatus: statusFilter,
			filters,
			titles: lookups.titles,
			divisions: lookups.divisions,
			departments: lookups.departments,
			costSales: lookups.costSales,
			supervisorMappings: lookups.supervisorMappings,
			activePersonnel: lookups.activePersonnel,
			locations: lookups.locations,
			nextPayrollId: lookups.nextPayrollId,
			meta: {
				current_page: page,
				total: 0,
				per_page: perPage
			},
			dataSource: 'error'
		};
	}
};

export const actions: Actions = {
	updateEmployee: async ({ request }) => {
		const formData = await request.formData();
		let rawId = Number(formData.get('id') || 0);
		let nama_karyawan = formData.get('nama_karyawan')?.toString() || '';
		const rawPayrollId = formData.get('payrollId')?.toString() || '';

		if (!rawId || rawId <= 0) {
			try {
				if (rawPayrollId) {
					const cleanPayroll = rawPayrollId.startsWith('EMP-') ? rawPayrollId.replace(/[^0-9]/g, '') : rawPayrollId;
					const found = await sql`
						SELECT id, nama_karyawan FROM master.m_karyawan 
						WHERE payroll_id = ${rawPayrollId} 
						   OR id = ${Number(cleanPayroll) || -1} 
						LIMIT 1
					`;
					if (found.length > 0) {
						rawId = found[0].id;
						if (!nama_karyawan) nama_karyawan = found[0].nama_karyawan;
					}
				}
				if ((!rawId || rawId <= 0) && nama_karyawan) {
					const foundByName = await sql`
						SELECT id FROM master.m_karyawan 
						WHERE nama_karyawan ILIKE ${nama_karyawan.trim()} 
						LIMIT 1
					`;
					if (foundByName.length > 0) rawId = foundByName[0].id;
				}
			} catch (fallbackIdErr) {
				console.warn('Fallback ID lookup failed in table action:', fallbackIdErr);
			}
		}

		if (!nama_karyawan && rawId > 0) {
			try {
				const existing = await sql`SELECT nama_karyawan FROM master.m_karyawan WHERE id = ${rawId} LIMIT 1`;
				if (existing.length > 0) nama_karyawan = existing[0].nama_karyawan;
			} catch (lookupErr) {
				console.warn('Fallback nama_karyawan lookup failed:', lookupErr);
			}
		}

		if (!rawId || !nama_karyawan) {
			return fail(400, { success: false, message: 'ID dan Nama Karyawan wajib diisi.' });
		}

		try {
			const subRaw = formData.get('subordinate_titles')?.toString();
			let subordinate_titles: Array<string | SubordinateTarget> | null = null;
			if (subRaw) {
				try {
					const parsed = JSON.parse(subRaw);
					if (Array.isArray(parsed)) {
						subordinate_titles = parsed;
					}
				} catch {
					subordinate_titles = subRaw.split(',').map((s) => s.trim()).filter(Boolean);
				}
			}

			const updateData: UpdateEmployeeData = {
				id: rawId,
				nama_karyawan,
				email: formData.get('email')?.toString() || null,
				telp1: formData.get('telp1')?.toString() || null,
				title: formData.get('title')?.toString() || null,
				div_id: formData.get('div_id')?.toString() || null,
				dept_id: formData.get('dept_id')?.toString() || null,
				cost_sales_id: formData.get('cost_sales_id')?.toString() || null,
				lokasi: formData.get('lokasi')?.toString() || null,
				status: formData.get('status')?.toString() || formData.get('status_karyawan')?.toString() || 'PERMANENT',
				aktif: formData.get('aktif')?.toString() || 'Y',
				tgl_masuk: formData.get('tgl_masuk')?.toString() || null,
				no_ktp: formData.get('no_ktp')?.toString() || null,
				no_npwp: formData.get('no_npwp')?.toString() || null,
				tempat_lahir: formData.get('tempat_lahir')?.toString() || null,
				tgl_lahir: formData.get('tgl_lahir')?.toString() || null,
				jenis_kelamin: formData.get('jenis_kelamin')?.toString() || null,
				agama: formData.get('agama')?.toString() || null,
				marital_status: formData.get('marital_status')?.toString() || null,
				alamat_ktp: formData.get('alamat_ktp')?.toString() || null,
				kota_ktp: formData.get('kota_ktp')?.toString() || null,
				pendidikan_terakhir: formData.get('pendidikan_terakhir')?.toString() || null,
				jurusan: formData.get('jurusan')?.toString() || null,
				title_atasan: formData.get('title_atasan')?.toString() || null,
				cc_atasan: formData.get('cc_atasan')?.toString() || null,
				subordinate_titles
			};

			const result = await updateEmployeeRecord(updateData);
			return { success: true, message: result.message, employee: result.employee };
		} catch (e: any) {
			return fail(500, { success: false, message: `Gagal memperbarui data karyawan: ${e?.message || 'Kesalahan database'}` });
		}
	},

	createEmployee: async ({ request }) => {
		const formData = await request.formData();
		const nama_karyawan = formData.get('nama_karyawan')?.toString() || '';

		if (!nama_karyawan || !nama_karyawan.trim()) {
			return fail(400, { success: false, message: 'Nama Lengkap Karyawan wajib diisi.' });
		}

		try {
			const subRaw = formData.get('subordinate_titles')?.toString();
			let subordinate_titles: Array<string | SubordinateTarget> | null = null;
			if (subRaw) {
				try {
					const parsed = JSON.parse(subRaw);
					if (Array.isArray(parsed)) {
						subordinate_titles = parsed;
					}
				} catch {
					subordinate_titles = subRaw.split(',').map((s) => s.trim()).filter(Boolean);
				}
			}

			const createData: CreateEmployeeData = {
				payroll_id: formData.get('payrollId')?.toString() || formData.get('payroll_id')?.toString() || null,
				nama_karyawan: nama_karyawan.trim(),
				email: formData.get('email')?.toString() || null,
				telp1: formData.get('telp1')?.toString() || null,
				title: formData.get('title')?.toString() || null,
				div_id: formData.get('div_id')?.toString() || null,
				dept_id: formData.get('dept_id')?.toString() || null,
				cost_sales_id: formData.get('cost_sales_id')?.toString() || null,
				lokasi: formData.get('lokasi')?.toString() || null,
				status: formData.get('status')?.toString() || formData.get('status_karyawan')?.toString() || 'PERMANENT',
				aktif: formData.get('aktif')?.toString() || 'Y',
				tgl_masuk: formData.get('tgl_masuk')?.toString() || null,
				no_ktp: formData.get('no_ktp')?.toString() || null,
				no_npwp: formData.get('no_npwp')?.toString() || null,
				tempat_lahir: formData.get('tempat_lahir')?.toString() || null,
				tgl_lahir: formData.get('tgl_lahir')?.toString() || null,
				jenis_kelamin: formData.get('jenis_kelamin')?.toString() || null,
				agama: formData.get('agama')?.toString() || null,
				marital_status: formData.get('marital_status')?.toString() || null,
				alamat_ktp: formData.get('alamat_ktp')?.toString() || null,
				kota_ktp: formData.get('kota_ktp')?.toString() || null,
				pendidikan_terakhir: formData.get('pendidikan_terakhir')?.toString() || null,
				jurusan: formData.get('jurusan')?.toString() || null,
				title_atasan: formData.get('title_atasan')?.toString() || null,
				cc_atasan: formData.get('cc_atasan')?.toString() || null,
				subordinate_titles
			};

			const result = await createEmployeeRecord(createData);
			return { success: true, message: result.message, employee: result.employee };
		} catch (e: any) {
			return fail(500, { success: false, message: `Gagal menambahkan karyawan baru: ${e?.message || 'Kesalahan database'}` });
		}
	}
};
