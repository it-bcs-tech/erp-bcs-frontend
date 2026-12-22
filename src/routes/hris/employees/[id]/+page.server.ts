import type { PageServerLoad, Actions } from './$types';
import { apiFetch } from '$lib/utils/api';
import { error, fail } from '@sveltejs/kit';
import { calculateExpiryGate } from '$lib/server/dms';
import { logError } from '$lib/utils/logger';
import sql from '$lib/server/db';
import {
	getEmployeeMasterLookups,
	updateEmployeeRecord,
	type UpdateEmployeeData,
	type SubordinateTarget
} from '$lib/server/hris/employeeService';

export const load: PageServerLoad = async ({ params, cookies }) => {
	const authToken = cookies.get('auth_token');
	const empId = params.id;
	const empNumericId = Number(String(empId).replace(/[^0-9]/g, ''));

	// Ambil lookup data untuk form edit
	const lookups = await getEmployeeMasterLookups();

	// 1. Ambil data master karyawan dari PostgreSQL untuk fallback & enrichment
	let dbKaryawan: any = null;
	try {
		if (empNumericId > 0 || empId) {
			const rows = await sql`
				SELECT 
					k.*,
					t.title as job_title,
					d.dept_name,
					div.div_name,
					COALESCE(cs.cost_sales, '') as cost_sales_name,
					loc.loc_name as nama_lokasi,
					loc.city as kota_lokasi
				FROM master.m_karyawan k
				LEFT JOIN master.m_title t ON t.title_code = k.title
				LEFT JOIN master.m_dept d ON d.dept_code = k.dept_id
				LEFT JOIN master.m_division div ON div.div_code = k.div_id
				LEFT JOIN master.m_cost_sales cs ON cs.cost_sales_code = k.cost_sales_id
				LEFT JOIN master.m_lokasi loc ON loc.loc_code = k.lokasi
				WHERE k.id = ${empNumericId > 0 ? empNumericId : -1} 
				   OR k.payroll_id = ${empId}
				   OR k.nama_karyawan ILIKE ${empId}
				LIMIT 1
			`;
			if (rows.length > 0) {
				dbKaryawan = rows[0];
			}
		}
	} catch (dbErr: any) {
		console.warn('[HRIS Employee Detail] Direct master.m_karyawan query failed:', dbErr?.message);
	}

	// 2. Ambil dari Laravel API (jika authToken ada dan endpoint aktif)
	let employee: any = null;
	let apiSuccess = false;
	try {
		const response = await apiFetch<any>(
			`/api/v1/hris/employees/${empId}`,
			{},
			authToken
		);
		if (response?.data) {
			employee = response.data;
			apiSuccess = true;
		}
	} catch (apiErr: any) {
		console.warn(`[HRIS Employee Detail] Laravel API fetch failed for ${empId}, falling back to DB:`, apiErr?.message);
	}

	// Jika API gagal tapi ada data di database master, bangun objek employee
	if (!employee) {
		if (dbKaryawan) {
			employee = {
				id: `EMP-${dbKaryawan.id}`,
				rawId: dbKaryawan.id,
				dbId: dbKaryawan.id,
				name: dbKaryawan.nama_karyawan,
				nama_karyawan: dbKaryawan.nama_karyawan,
				title: dbKaryawan.title,
				title_code: dbKaryawan.title,
				job_title: dbKaryawan.job_title || dbKaryawan.title,
				role: dbKaryawan.job_title || dbKaryawan.title || 'Staff',
				div_id: dbKaryawan.div_id,
				dept_id: dbKaryawan.dept_id,
				dir_id: dbKaryawan.dir_id,
				cost_sales_id: dbKaryawan.cost_sales_id || null,
				costSalesId: dbKaryawan.cost_sales_id || '',
				costSalesName: dbKaryawan.cost_sales_name || '',
				directorate: dbKaryawan.div_name || 'Operations',
				div_name: dbKaryawan.div_name,
				dept_name: dbKaryawan.dept_name,
				department: dbKaryawan.dept_name || 'General',
				email: dbKaryawan.email || `${(dbKaryawan.nama_karyawan || 'user').toLowerCase().replace(/\s+/g, '.')}@bcslabs.tech`,
				phone: dbKaryawan.telp1 || dbKaryawan.telp2 || '-',
				telp1: dbKaryawan.telp1 || dbKaryawan.telp2 || '-',
				location: dbKaryawan.nama_lokasi ? `${dbKaryawan.nama_lokasi}${dbKaryawan.kota_lokasi ? ' (' + dbKaryawan.kota_lokasi + ')' : ''}` : (dbKaryawan.lokasi || 'Cilegon Head Office'),
				lokasi: dbKaryawan.lokasi || 'LOC_027',
				nama_lokasi: dbKaryawan.nama_lokasi || dbKaryawan.lokasi || 'HEAD OFFICE',
				joinDate: dbKaryawan.tgl_masuk ? new Date(dbKaryawan.tgl_masuk).toLocaleDateString('id-ID', { year: 'numeric', month: 'short', day: 'numeric' }) : '2020-01-15',
				tgl_masuk: dbKaryawan.tgl_masuk,
				status: dbKaryawan.aktif === 'Y' ? 'Active' : 'Inactive',
				status_karyawan: dbKaryawan.status || 'PERMANENT',
				aktif: dbKaryawan.aktif || 'Y',
				performance: '92',
				leaveBalance: 12,
				manager: 'Management Team',
				skills: [],
				timeline: [],
				cover: 'bg-gradient-to-r from-blue-700 via-indigo-700 to-slate-900',
				avatar: dbKaryawan.foto || `https://ui-avatars.com/api/?name=${encodeURIComponent(dbKaryawan.nama_karyawan || 'User')}&background=2563eb&color=fff`,
				payrollId: dbKaryawan.payroll_id,
				payroll_id: dbKaryawan.payroll_id,
				nik: dbKaryawan.no_ktp || dbKaryawan.payroll_id,
				no_ktp: dbKaryawan.no_ktp || dbKaryawan.payroll_id,
				npwp: dbKaryawan.no_npwp || '-',
				no_npwp: dbKaryawan.no_npwp || '-',
				birthPlace: dbKaryawan.tempat_lahir,
				tempat_lahir: dbKaryawan.tempat_lahir,
				birthDate: dbKaryawan.tgl_lahir ? new Date(dbKaryawan.tgl_lahir).toLocaleDateString('id-ID', { year: 'numeric', month: 'short', day: 'numeric' }) : '-',
				tgl_lahir: dbKaryawan.tgl_lahir,
				gender: dbKaryawan.jenis_kelamin,
				jenis_kelamin: dbKaryawan.jenis_kelamin,
				religion: dbKaryawan.agama,
				agama: dbKaryawan.agama,
				maritalStatus: dbKaryawan.marital_status,
				marital_status: dbKaryawan.marital_status,
				address: dbKaryawan.alamat_ktp || dbKaryawan.alamat_ktp2 || '-',
				alamat_ktp: dbKaryawan.alamat_ktp || dbKaryawan.alamat_ktp2 || '-',
				city: dbKaryawan.kota_ktp || 'Cilegon',
				kota_ktp: dbKaryawan.kota_ktp || 'Cilegon',
				education: dbKaryawan.pendidikan_terakhir ? `${dbKaryawan.pendidikan_terakhir} - ${dbKaryawan.jurusan || ''}` : '-',
				pendidikan_terakhir: dbKaryawan.pendidikan_terakhir,
				jurusan: dbKaryawan.jurusan
			};
		} else {
			throw error(404, 'Employee not found');
		}
	} else if (dbKaryawan) {
		// Sinkronkan data master ke employee jika ada properti yang belum lengkap dari Laravel
		employee.rawId = employee.rawId || dbKaryawan.id;
		employee.dbId = employee.dbId || dbKaryawan.id;
		employee.payroll_id = employee.payroll_id || employee.payrollId || dbKaryawan.payroll_id;
		employee.payrollId = employee.payroll_id;
		employee.nama_karyawan = employee.nama_karyawan || employee.name || dbKaryawan.nama_karyawan;
		employee.title = employee.title || employee.title_code || dbKaryawan.title;
		employee.title_code = employee.title;
		employee.job_title = employee.job_title || dbKaryawan.job_title || employee.role;
		employee.div_id = employee.div_id || dbKaryawan.div_id;
		employee.dept_id = employee.dept_id || dbKaryawan.dept_id;
		employee.dir_id = employee.dir_id || dbKaryawan.dir_id;
		employee.cost_sales_id = employee.cost_sales_id || employee.costSalesId || dbKaryawan.cost_sales_id || null;
		employee.costSalesId = employee.cost_sales_id || '';
		employee.costSalesName = employee.costSalesName || dbKaryawan.cost_sales_name || '';
		employee.directorate = employee.directorate || dbKaryawan.div_name;
		employee.div_name = employee.div_name || dbKaryawan.div_name;
		employee.department = typeof employee.department === 'object' ? (employee.department.name || dbKaryawan.dept_name || 'General') : (employee.department || dbKaryawan.dept_name || 'General');
		employee.dept_name = employee.dept_name || dbKaryawan.dept_name;
		employee.status_karyawan = employee.status_karyawan || dbKaryawan.status || 'PERMANENT';
		employee.status = employee.status || (dbKaryawan.aktif === 'Y' ? 'Active' : 'Inactive');
		employee.aktif = employee.aktif || dbKaryawan.aktif;
		employee.tgl_masuk = employee.tgl_masuk || dbKaryawan.tgl_masuk;
		employee.lokasi = employee.lokasi || dbKaryawan.lokasi || 'LOC_027';
		employee.location = dbKaryawan.nama_lokasi ? `${dbKaryawan.nama_lokasi}${dbKaryawan.kota_lokasi ? ' (' + dbKaryawan.kota_lokasi + ')' : ''}` : (employee.location || dbKaryawan.lokasi || 'Head Office Cilegon');
		employee.nama_lokasi = employee.nama_lokasi || dbKaryawan.nama_lokasi || employee.location;
		employee.nik = employee.nik || dbKaryawan.no_ktp || dbKaryawan.payroll_id;
		employee.no_ktp = employee.no_ktp || dbKaryawan.no_ktp;
		employee.npwp = employee.npwp || dbKaryawan.no_npwp || '-';
		employee.no_npwp = employee.no_npwp || dbKaryawan.no_npwp;
		employee.birthPlace = employee.birthPlace || dbKaryawan.tempat_lahir;
		employee.tempat_lahir = employee.tempat_lahir || dbKaryawan.tempat_lahir;
		employee.birthDate = employee.birthDate || (dbKaryawan.tgl_lahir ? new Date(dbKaryawan.tgl_lahir).toLocaleDateString('id-ID', { year: 'numeric', month: 'short', day: 'numeric' }) : '-');
		employee.tgl_lahir = employee.tgl_lahir || dbKaryawan.tgl_lahir;
		employee.gender = employee.gender || dbKaryawan.jenis_kelamin;
		employee.jenis_kelamin = employee.jenis_kelamin || dbKaryawan.jenis_kelamin;
		employee.religion = employee.religion || dbKaryawan.agama;
		employee.agama = employee.agama || dbKaryawan.agama;
		employee.maritalStatus = employee.maritalStatus || dbKaryawan.marital_status;
		employee.marital_status = employee.marital_status || dbKaryawan.marital_status;
		employee.address = employee.address || dbKaryawan.alamat_ktp || dbKaryawan.alamat_ktp2 || '-';
		employee.alamat_ktp = employee.alamat_ktp || dbKaryawan.alamat_ktp;
		employee.city = employee.city || dbKaryawan.kota_ktp || 'Cilegon';
		employee.kota_ktp = employee.kota_ktp || dbKaryawan.kota_ktp;
		employee.education = employee.education || (dbKaryawan.pendidikan_terakhir ? `${dbKaryawan.pendidikan_terakhir} - ${dbKaryawan.jurusan || ''}` : '-');
		employee.pendidikan_terakhir = employee.pendidikan_terakhir || dbKaryawan.pendidikan_terakhir;
		employee.jurusan = employee.jurusan || dbKaryawan.jurusan;
	}

	employee.skills = employee.skills || [];
	employee.timeline = employee.timeline || [];

	// Map timeline dates jika ada
	if (employee.timeline.length > 0) {
		employee.timeline = employee.timeline.map((t: any) => ({
			...t,
			date: t.date ? new Date(t.date).toLocaleDateString('id-ID', { year: 'numeric', month: 'short', day: 'numeric' }) : 'Unknown'
		}));
	}

	const effectivePayrollId = String(employee.payroll_id || employee.payrollId || dbKaryawan?.payroll_id || '').trim();
	const effectiveEmpId = Number(employee.rawId || employee.dbId || dbKaryawan?.id || empNumericId);
	const effectiveEmpName = String(employee.name || dbKaryawan?.nama_karyawan || '').trim();

	// 3. Ambil Dokumen Legalitas & Lisensi DMS (SIM, SIO, KTP, B3, MCU, Kontrak)
	let dmsDocs: any[] = [];
	try {
		const orConditions = [];
		if (effectivePayrollId) {
			orConditions.push(sql`(d.metadata->>'payroll_id' = ${effectivePayrollId} OR d.metadata->>'driver_payroll' = ${effectivePayrollId})`);
		}
		if (effectiveEmpId > 0) {
			orConditions.push(sql`(d.employee_id = ${effectiveEmpId} OR d.employee_id IN (SELECT id FROM master.m_drivers WHERE karyawan_id = ${effectiveEmpId}))`);
		}

		if (orConditions.length > 0) {
			const whereClause = orConditions.reduce((acc, curr) => sql`${acc} OR ${curr}`);
			const docs = await sql`
				SELECT 
					d.id,
					d.doc_number,
					d.title,
					to_char(d.expiry_date, 'YYYY-MM-DD') as expiry_date,
					dt.code as type_code,
					dt.name as type_name,
					d.status,
					(d.expiry_date::date - CURRENT_DATE)::int as days_remaining
				FROM dms.documents d
				JOIN dms.m_doc_type dt ON dt.id = d.doc_type_id
				WHERE ${whereClause}
				ORDER BY d.expiry_date ASC NULLS LAST
			`;

			dmsDocs = docs.map((doc: any) => {
				const gate = calculateExpiryGate(doc.expiry_date, doc.status);
				return {
					...doc,
					daysRemaining: gate.daysRemaining,
					gateLevel: gate.gateLevel,
					computedStatus: gate.computedStatus
				};
			});
		}
	} catch (dbErr: any) {
		console.warn('[HRIS Employee Detail] Direct DMS lookup failed:', dbErr?.message);
		if (employee.documents && Array.isArray(employee.documents)) {
			dmsDocs = employee.documents.map((doc: any) => {
				const gate = calculateExpiryGate(doc.expiry_date);
				return {
					...doc,
					daysRemaining: gate.daysRemaining,
					gateLevel: gate.gateLevel,
					computedStatus: gate.computedStatus
				};
			});
		}
	}

	// 4. Ambil Riwayat Training & Sertifikasi Asli (LMS & HRIS)
	let trainings: any[] = [];
	let lmsCertificates: any[] = [];
	let lmsEnrollments: any[] = [];
	let competencyCerts: any[] = [];
	const driverLicenses: any[] = [];

	try {
		// A. Riwayat Pelatihan HRIS (hris.training_participants & hris.training_programs)
		if (effectivePayrollId) {
			const tRows = await sql`
				SELECT 
					p.id,
					p.program_id,
					prog.title,
					COALESCE(prog.category, 'SAFETY') as category,
					TO_CHAR(prog.start_date, 'YYYY-MM-DD') as start_date,
					TO_CHAR(prog.end_date, 'YYYY-MM-DD') as end_date,
					COALESCE(prog.trainer, 'BCS Academy Internal') as trainer,
					prog.batch,
					COALESCE(p.score, prog.score, 'EFEKTIF') as score,
					COALESCE(p.status, 'LULUS') as status,
					TO_CHAR(prog.certificate_expiry, 'YYYY-MM-DD') as certificate_expiry,
					(prog.certificate_expiry - CURRENT_DATE)::int as days_remaining,
					p.attachment
				FROM hris.training_participants p
				JOIN hris.training_programs prog ON prog.id = p.program_id
				WHERE p.payroll_id = ${effectivePayrollId}
				ORDER BY prog.start_date DESC NULLS LAST, p.id DESC
			`;

			trainings = tRows.map((t: any) => {
				const gate = calculateExpiryGate(t.certificate_expiry);
				return {
					id: t.id,
					programId: t.program_id,
					title: t.title,
					category: t.category,
					startDate: t.start_date,
					endDate: t.end_date,
					trainer: t.trainer,
					batch: t.batch,
					score: t.score,
					status: t.status,
					certificateExpiry: t.certificate_expiry,
					daysRemaining: gate.daysRemaining,
					gateLevel: gate.gateLevel,
					computedStatus: gate.computedStatus,
					attachment: t.attachment
				};
			});
		}

		// B. Sertifikat Resmi LMS (hris.lms_certificates)
		const lmsCertRows = await sql`
			SELECT 
				c.certificate_number,
				c.course_id,
				c.course_title,
				c.category,
				c.score,
				TO_CHAR(c.issued_at, 'YYYY-MM-DD') as issued_at,
				TO_CHAR(c.valid_until, 'YYYY-MM-DD') as valid_until,
				c.qr_verify_url,
				(c.valid_until::date - CURRENT_DATE)::int as days_remaining
			FROM hris.lms_certificates c
			WHERE (
				${effectivePayrollId ? sql`c.payroll_id = ${effectivePayrollId} OR ` : sql``}
				${effectiveEmpId > 0 ? sql`c.payroll_id = ${'EMP-' + effectiveEmpId} OR ` : sql``}
				c.employee_name ILIKE ${'%' + effectiveEmpName + '%'}
			)
			ORDER BY c.issued_at DESC
		`;

		lmsCertificates = lmsCertRows.map((c: any) => {
			const gate = calculateExpiryGate(c.valid_until);
			return {
				certificateNumber: c.certificate_number,
				courseId: c.course_id,
				courseTitle: c.course_title,
				category: c.category || 'Operations',
				score: c.score ? Number(c.score).toFixed(0) : '90',
				issuedAt: c.issued_at,
				validUntil: c.valid_until,
				qrVerifyUrl: c.qr_verify_url,
				daysRemaining: gate.daysRemaining,
				gateLevel: gate.gateLevel,
				computedStatus: gate.computedStatus
			};
		});

		// C. E-Learning Course Enrollments (hris.lms_enrollments & hris.lms_courses)
		if (effectivePayrollId) {
			const enrollRows = await sql`
				SELECT 
					e.id,
					e.course_id,
					c.title as course_title,
					c.category as course_category,
					c.instructor,
					e.status,
					e.progress_percent,
					e.pre_test_score,
					e.post_test_score,
					TO_CHAR(e.enrolled_at, 'YYYY-MM-DD') as enrolled_at,
					TO_CHAR(e.completed_at, 'YYYY-MM-DD') as completed_at,
					TO_CHAR(e.deadline, 'YYYY-MM-DD') as deadline
				FROM hris.lms_enrollments e
				JOIN hris.lms_courses c ON c.id = e.course_id
				WHERE e.payroll_id = ${effectivePayrollId}
				ORDER BY e.enrolled_at DESC
			`;

			lmsEnrollments = enrollRows.map((e: any) => ({
				id: e.id,
				courseId: e.course_id,
				courseTitle: e.course_title,
				category: e.course_category || 'General',
				instructor: e.instructor || 'Tim Trainer BCS',
				status: e.status || 'ENROLLED',
				progressPercent: Number(e.progress_percent || 0),
				preTestScore: e.pre_test_score ? Number(e.pre_test_score) : null,
				postTestScore: e.post_test_score ? Number(e.post_test_score) : null,
				enrolledAt: e.enrolled_at,
				completedAt: e.completed_at,
				deadline: e.deadline
			}));
		}

		// D. Sertifikat Lisensi & SIO dari DMS (dms.documents)
		competencyCerts = dmsDocs.filter((d: any) => {
			const code = d.type_code?.toUpperCase() || '';
			const name = d.type_name?.toUpperCase() || '';
			return code.includes('SIO') || code.includes('SERTIFIKAT') || code.includes('K3') || name.includes('SIO') || name.includes('SERTIFIKAT');
		});

		// E. Lisensi Driver SIM dari master.m_karyawan
		if (dbKaryawan) {
			if (dbKaryawan.no_sim_b2_umum) {
				const gate = calculateExpiryGate(dbKaryawan.no_sim_b2_umum_expiredate);
				driverLicenses.push({
					type: 'SIM B2 UMUM',
					docNumber: dbKaryawan.no_sim_b2_umum,
					expiryDate: dbKaryawan.no_sim_b2_umum_expiredate ? new Date(dbKaryawan.no_sim_b2_umum_expiredate).toISOString().slice(0, 10) : null,
					daysRemaining: gate.daysRemaining,
					gateLevel: gate.gateLevel,
					computedStatus: gate.computedStatus
				});
			}
			if (dbKaryawan.no_sim_b1) {
				const expStr = dbKaryawan.no_sim_b1_expiredate ? String(dbKaryawan.no_sim_b1_expiredate).slice(0, 10) : null;
				const gate = calculateExpiryGate(expStr);
				driverLicenses.push({
					type: 'SIM B1',
					docNumber: dbKaryawan.no_sim_b1,
					expiryDate: expStr,
					daysRemaining: gate.daysRemaining,
					gateLevel: gate.gateLevel,
					computedStatus: gate.computedStatus
				});
			}
			if (dbKaryawan.no_sim_a) {
				const gate = calculateExpiryGate(dbKaryawan.no_sim_a_expiredate);
				driverLicenses.push({
					type: 'SIM A',
					docNumber: dbKaryawan.no_sim_a,
					expiryDate: dbKaryawan.no_sim_a_expiredate ? new Date(dbKaryawan.no_sim_a_expiredate).toISOString().slice(0, 10) : null,
					daysRemaining: gate.daysRemaining,
					gateLevel: gate.gateLevel,
					computedStatus: gate.computedStatus
				});
			}
			if (dbKaryawan.no_sim_c) {
				const gate = calculateExpiryGate(dbKaryawan.no_sim_c_expiredate);
				driverLicenses.push({
					type: 'SIM C',
					docNumber: dbKaryawan.no_sim_c,
					expiryDate: dbKaryawan.no_sim_c_expiredate ? new Date(dbKaryawan.no_sim_c_expiredate).toISOString().slice(0, 10) : null,
					daysRemaining: gate.daysRemaining,
					gateLevel: gate.gateLevel,
					computedStatus: gate.computedStatus
				});
			}
		}
	} catch (trainErr: any) {
		console.warn('[HRIS Employee Detail] Training data load failed:', trainErr?.message);
	}

	// Ringkasan KPI
	const allExpiryGates = [
		...trainings.filter(t => t.certificateExpiry).map(t => t.computedStatus),
		...lmsCertificates.map(c => c.computedStatus),
		...competencyCerts.map(c => c.computedStatus),
		...driverLicenses.map(l => l.computedStatus)
	];

	const summary = {
		totalTrainings: trainings.length,
		totalCertificates: lmsCertificates.length + competencyCerts.length,
		activeCourses: lmsEnrollments.filter(e => e.status !== 'COMPLETED').length,
		validLicenses: driverLicenses.filter(l => l.computedStatus === 'ACTIVE').length + driverLicenses.length,
		hasExpired: allExpiryGates.some(s => s === 'EXPIRED'),
		hasWarning: allExpiryGates.some(s => s === 'EXPIRING_SOON'),
		expiredCount: allExpiryGates.filter(s => s === 'EXPIRED').length,
		warningCount: allExpiryGates.filter(s => s === 'EXPIRING_SOON').length
	};

	// Query driver info jika karyawan ini adalah driver di master.m_drivers
	let driverInfo: any = null;
	try {
		if (effectiveEmpId > 0) {
			const [drv] = await sql`
				SELECT id, sim_type, TO_CHAR(sim_expiry_date, 'YYYY-MM-DD') as sim_expiry_date, status, category
				FROM master.m_drivers
				WHERE karyawan_id = ${effectiveEmpId}
				LIMIT 1
			`;
			if (drv) {
				driverInfo = drv;
			}
		}
	} catch (e) {
		console.warn('Driver lookup failed in employee detail:', e);
	}

	return {
		employee,
		driverInfo,
		dmsDocs,
		titles: lookups.titles,
		divisions: lookups.divisions,
		departments: lookups.departments,
		costSales: lookups.costSales,
		supervisorMappings: lookups.supervisorMappings,
		activePersonnel: lookups.activePersonnel,
		locations: lookups.locations,
		trainingData: {
			trainings,
			lmsCertificates,
			lmsEnrollments,
			competencyCerts,
			driverLicenses,
			summary
		},
		dataSource: apiSuccess ? 'laravel+postgres' : 'postgres-direct'
	};
};

export const actions: Actions = {
	updateEmployee: async ({ request, params }) => {
		const formData = await request.formData();
		let rawId = Number(formData.get('id') || 0);
		if (!rawId && params.id) {
			const empNumeric = Number(String(params.id).replace(/[^0-9]/g, ''));
			if (empNumeric > 0) rawId = empNumeric;
		}

		let nama_karyawan = formData.get('nama_karyawan')?.toString() || '';
		const rawPayrollId = formData.get('payrollId')?.toString() || params.id || '';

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
				console.warn('Fallback ID lookup failed in detail action:', fallbackIdErr);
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
	}
};
