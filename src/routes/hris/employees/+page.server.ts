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

export const load: PageServerLoad = async ({ cookies, url }) => {
	const authToken = cookies.get('auth_token');
	
	const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
	const perPage = 10;
	const searchQuery = (url.searchParams.get('search') || '').trim();
	const directorateFilter = url.searchParams.get('directorate') || url.searchParams.get('department') || 'All';
	const statusFilter = url.searchParams.get('status') || 'Active';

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

	// Ambil daftar karyawan aktif yang sedang cuti hari ini (Approved di presensi.leaves) & jumlah per status
	let onLeaveIds: number[] = [];
	try {
		const leaveRows = await sql`
			SELECT DISTINCT mp.karyawan_id::int as karyawan_id
			FROM presensi.leaves l
			JOIN master.m_presensi mp ON mp.id = l.user_id
			WHERE LOWER(l.status) = 'approved'
				AND CURRENT_DATE BETWEEN l.start_date::date AND l.end_date::date
				AND mp.karyawan_id IS NOT NULL
		`;
		onLeaveIds = leaveRows.map((r: any) => Number(r.karyawan_id)).filter((id: number) => id > 0);
	} catch {
		onLeaveIds = [];
	}
	const onLeaveSet = new Set<number>(onLeaveIds);

	let statusCounts = { active: 0, onLeave: 0, inactive: 0, all: 0 };
	try {
		const [agg] = await sql`
			SELECT
				COUNT(*) FILTER (WHERE aktif = 'Y')::int as active_count,
				COUNT(*) FILTER (WHERE aktif <> 'Y' OR aktif IS NULL)::int as inactive_count,
				COUNT(*)::int as all_count
			FROM master.m_karyawan
		`;
		let activeOnLeaveCount = 0;
		if (onLeaveIds.length > 0) {
			const [olAgg] = await sql`
				SELECT COUNT(*)::int as cnt
				FROM master.m_karyawan
				WHERE aktif = 'Y' AND id IN ${sql(onLeaveIds)}
			`;
			activeOnLeaveCount = olAgg?.cnt || 0;
		}
		statusCounts = {
			active: agg?.active_count || 0,
			onLeave: activeOnLeaveCount,
			inactive: agg?.inactive_count || 0,
			all: agg?.all_count || 0
		};
	} catch {
		// Biarkan default 0 jika query agregat gagal
	}

	// 2. Ambil data dari API Laravel terlebih dahulu (jika ada)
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

		if (response && response.status === 'success' && response.data !== undefined) {
			const rawList = Array.isArray(response.data) ? response.data : (response.data?.employees || []);
			const total = response.meta?.total ?? rawList.length;
			const paginatedEmployees = response.meta ? rawList : rawList.slice((page - 1) * perPage, page * perPage);

			// Pengayaan data karyawan Laravel dari master.m_karyawan agar seluruh field form & detail lengkap
			const empNumIds = paginatedEmployees
				.map((e: any) => {
					const raw = e.rawId || e.dbId || e.id;
					const num = typeof raw === 'number' ? raw : Number(String(raw || '').replace(/[^0-9]/g, ''));
					return num > 0 ? num : 0;
				})
				.filter((id: number) => id > 0);
			const payrollIds = paginatedEmployees
				.map((e: any) => e.payroll_id || e.payrollId || e.nik || '')
				.filter((p: string) => Boolean(p && !p.startsWith('EMP-')));

			if (empNumIds.length > 0 || payrollIds.length > 0) {
				try {
					const dbRows = await sql`
						SELECT 
							k.id, k.payroll_id, k.nama_karyawan, k.title, k.div_id, k.dept_id, k.cost_sales_id, k.status, k.lokasi, k.aktif,
							k.tgl_masuk, k.tgl_keluar, k.email, k.no_ktp, k.no_npwp, k.tempat_lahir, k.tgl_lahir, k.jenis_kelamin,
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
							OR ${payrollIds.length > 0 ? sql`k.payroll_id IN ${sql(payrollIds)}` : sql`1=0`}
						)
					`;
					
					paginatedEmployees.forEach((e: any) => {
						const raw = e.rawId || e.dbId || e.id;
						const numId = typeof raw === 'number' ? raw : Number(String(raw || '').replace(/[^0-9]/g, ''));
						const pId = e.payroll_id || e.payrollId || '';

						// Cocokkan ID numerik secara presisi agar karyawan bernama kembar tidak tertukar NIK/statusnya
						const db = numId > 0
							? dbRows.find((r: any) => Number(r.id) === numId)
							: dbRows.find((r: any) => pId && r.payroll_id === pId);

						if (db) {
							const dbIdNum = Number(db.id);
							e.rawId = dbIdNum;
							e.dbId = dbIdNum;
							e.id = `EMP-${String(dbIdNum).padStart(3, '0')}`;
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
							if (db.aktif !== 'Y') {
								e.status = 'Inactive';
							} else if (onLeaveSet.has(dbIdNum) || e.status === 'On Leave') {
								e.status = 'On Leave';
							} else {
								e.status = 'Active';
							}
							e.status_karyawan = db.status || 'PERMANENT';
							e.aktif = db.aktif || 'Y';
							e.tgl_keluar = db.tgl_keluar || null;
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
							if (db.email && String(db.email).trim() !== '') {
								e.email = String(db.email).trim();
							}
						}
					});
				} catch (enrichErr) {
					console.warn('[HRIS Employees] Failed to enrich Laravel list from PostgreSQL:', enrichErr);
				}
			}

			return {
				employees: paginatedEmployees,
				directorates: response.data?.directorates || directorates,
				activeDirectorate: directorateFilter,
				activeStatus: statusFilter,
				statusCounts,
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
		const statusCondition = statusFilter === 'Inactive'
			? sql`(k.aktif <> 'Y' OR k.aktif IS NULL)`
			: statusFilter === 'On Leave'
				? sql`k.aktif = 'Y' AND k.id IN ${sql(onLeaveIds.length > 0 ? onLeaveIds : [-1])}`
				: statusFilter === 'All'
					? sql`1=1`
					: sql`k.aktif = 'Y'`;

		const countResult = await sql`
			SELECT COUNT(*)::int as total
			FROM master.m_karyawan k
			LEFT JOIN master.m_title t ON t.title_code = k.title
			LEFT JOIN master.m_dept d ON d.dept_code = k.dept_id
			LEFT JOIN master.m_division md ON md.div_code = k.div_id
			WHERE ${statusCondition}
				AND (${searchQuery} = '' OR k.nama_karyawan ILIKE ${'%' + searchQuery + '%'} OR k.payroll_id ILIKE ${'%' + searchQuery + '%'} OR t.title ILIKE ${'%' + searchQuery + '%'})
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
				k.tgl_keluar,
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
				AND (${searchQuery} = '' OR k.nama_karyawan ILIKE ${'%' + searchQuery + '%'} OR k.payroll_id ILIKE ${'%' + searchQuery + '%'} OR t.title ILIKE ${'%' + searchQuery + '%'})
				AND (${directorateFilter} = 'All' OR k.div_id = ${directorateFilter} OR md.div_name ILIKE ${directorateFilter})
			ORDER BY k.nama_karyawan ASC, k.id ASC
			LIMIT ${perPage} OFFSET ${(page - 1) * perPage}
		`;

		const employees = rows.map((r: any) => {
			const dbIdNum = Number(r.id);
			const empStatus = r.aktif !== 'Y'
				? 'Inactive'
				: onLeaveSet.has(dbIdNum)
					? 'On Leave'
					: 'Active';

			return {
				id: `EMP-${String(dbIdNum).padStart(3, '0')}`,
				rawId: dbIdNum,
				dbId: dbIdNum,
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
				status: empStatus,
				aktif: r.aktif,
				tgl_keluar: r.tgl_keluar,
				status_karyawan: r.status_karyawan || 'PERMANENT',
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
			};
		});

		return {
			employees,
			directorates,
			activeDirectorate: directorateFilter,
			activeStatus: statusFilter,
			statusCounts,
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
			statusCounts,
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
