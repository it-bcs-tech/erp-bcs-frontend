<script lang="ts">
	import { enhance } from '$app/forms';
	import { notifySuccess, notifyError } from '$lib/stores/notifications';

	let { data } = $props();

	// Submission Feedback State
	let isSubmitting = $state(false);
	let notificationAlert = $state<{ type: 'success' | 'error'; title: string; message: string } | null>(null);

	// Derived Master Data from Server
	const activeAssessors = $derived((data as any).activeAssessors || []);
	const directHierarchy = $derived((data as any).directHierarchy || []);
	const activeEmployees = $derived((data as any).activeEmployees || []);
	const jobStandards = $derived((data as any).jobStandards || []);
	const competencyLibrary = $derived((data as any).competencyLibrary || []);
	const existingAssessments = $derived((data as any).existingAssessments || []);
	const currentYear = new Date().getFullYear();
	const assessmentPeriods = $derived((data as any).assessmentPeriods || [String(currentYear), String(currentYear - 1), String(currentYear - 2)]);
	const currentUser = $derived((data as any).currentUser);

	// Deteksi Hak Akses Admin / HR (Bisa bertindak seperti Superadmin di halaman Assessments)
	const isAdmin = $derived.by(() => {
		if (!currentUser) return false;
		const roleLower = (currentUser.role || '').toLowerCase();
		const divUpper = (currentUser.division || '').toUpperCase();
		const divCode = (currentUser.divisionCode || '').toUpperCase();
		const email = (currentUser.email || '').toLowerCase();

		// 1. Superadmin & Developer
		const isSuperAdmin = (
			['superadmin', 'administrator', 'superhyperadmin', 'super_admin'].includes(roleLower) ||
			roleLower.includes('admin') ||
			email === 'superhyperadmin@bcs-logistics.co.id'
		);

		// 2. HR / Human Capital
		const isHr = (
			roleLower === 'hr' ||
			roleLower.includes('hr') ||
			roleLower.includes('human_capital') ||
			divCode === 'DV_37' ||
			divUpper.includes('HUMAN CAPITAL') ||
			divUpper.includes('HRD')
		);

		return isSuperAdmin || isHr;
	});

	// State Filter Lingkup Data untuk HR/Admin (Seluruh Perusahaan vs Tim Atasan Terpilih)
	let hrScopeFilter = $state<'all' | 'selected_assessor'>('all');

	// Periksa apakah user login terdaftar sebagai atasan
	const userAssessorMatch = $derived(
		activeAssessors.find((a: any) => a.payrollId === currentUser?.payrollId)
	);

	// State Asesor Terpilih (Default ke user login jika terdaftar sebagai atasan)
	let selectedAssessorPayrollId = $state(
		activeAssessors.find((a: any) => a.payrollId === currentUser?.payrollId)?.payrollId ||
		activeAssessors.find((a: any) => a.positionTitle?.toUpperCase().includes('STORAGE') || a.positionTitle?.toUpperCase().includes('SPV'))?.payrollId ||
		(activeAssessors[0]?.payrollId || '')
	);

	// Kunci otomatis ke user login jika pengguna adalah atasan/supervisor biasa (non-admin)
	$effect(() => {
		if (!isAdmin && userAssessorMatch && selectedAssessorPayrollId !== userAssessorMatch.payrollId) {
			selectedAssessorPayrollId = userAssessorMatch.payrollId;
		}
	});

	const currentAssessor = $derived.by(() => {
		return activeAssessors.find((a: any) => a.payrollId === selectedAssessorPayrollId) || activeAssessors[0] || null;
	});

	// Semua Relasi Bawahan Langsung yang Berlaku untuk Asesor Terpilih (Cost Sales aware + legacy fallback)
	const directSubordinateRelations = $derived.by(() => {
		if (!currentAssessor) return [];
		const assessorCc = (currentAssessor.costSalesId || '').trim();
		const allForTitle = directHierarchy.filter((h: any) => h.titleAtasan === currentAssessor.titleCode);
		const scoped = assessorCc
			? allForTitle.filter((h: any) => (h.ccAtasan || '').trim() === assessorCc)
			: [];

		if (scoped.length > 0) {
			const activeScoped = scoped.filter((h: any) => h.status === '1');
			return activeScoped.length > 0 ? activeScoped : scoped;
		}

		const unscoped = allForTitle.filter((h: any) => !(h.ccAtasan || '').trim());
		const activeUnscoped = unscoped.filter((h: any) => h.status === '1');
		return activeUnscoped.length > 0 ? activeUnscoped : unscoped;
	});

	// Semua Jabatan Bawahan Langsung untuk Asesor Terpilih
	const directSubordinateTitles = $derived.by(() => {
		const seen = new Set<string>();
		const list: Array<{ code: string; title: string; ccBawahan: string | null }> = [];
		for (const h of directSubordinateRelations) {
			const key = `${h.titleBawahan}::${h.ccBawahan || ''}`;
			if (!seen.has(key)) {
				seen.add(key);
				list.push({
					code: h.titleBawahan,
					title: h.namaJabatanBawahan,
					ccBawahan: h.ccBawahan || null
				});
			}
		}
		return list;
	});

	// Semua Anggota Tim Bawahan Langsung (Cross-Position, Cost Sales aware)
	const allDirectSubordinates = $derived.by(() => {
		if (!currentAssessor || directSubordinateRelations.length === 0) return [];
		return activeEmployees.filter((e: any) => {
			const empCc = (e.costSalesId || '').trim();
			return directSubordinateRelations.some((row: any) => {
				const rowCc = (row.ccBawahan || '').trim();
				return e.titleCode === row.titleBawahan && (!rowCc || empCc === rowCc);
			});
		});
	});

	// State Periode Penilaian
	let selectedPeriod = $state(String(new Date().getFullYear()));

	// State Filter Bawahan di Panel Kiri
	let subordinateSearchQuery = $state('');
	let subordinatePositionFilter = $state('All');
	let subordinateStatusFilter = $state<'All' | 'Unassessed' | 'Assessed'>('All');

	// Helper Status Asesmen Karyawan
	function getEmployeeAssessmentStatus(payrollId: string, positionTitle: string, divisionName?: string) {
		const posLower = positionTitle.toLowerCase();
		const divLower = (divisionName || '').toLowerCase();

		let requiredComps = jobStandards.filter((s: any) => {
			if (s.positionTitle.toLowerCase() !== posLower) return false;
			return divLower ? (s.division || s.department || '').toLowerCase() === divLower : true;
		});

		// Fallback jika divisi bersangkutan belum memiliki standar tersendiri
		if (requiredComps.length === 0) {
			requiredComps = jobStandards.filter((s: any) => s.positionTitle.toLowerCase() === posLower);
		}

		// De-duplikasi kompetensi jika ada duplikasi posisi dari multi-divisi
		const uniqueReqMap = new Map<string, any>();
		for (const item of requiredComps) {
			const code = item.competencyCode || item.code || item.id;
			if (code && !uniqueReqMap.has(code)) {
				uniqueReqMap.set(code, item);
			}
		}
		requiredComps = Array.from(uniqueReqMap.values());

		const assessedComps = existingAssessments.filter((a: any) => a.payrollId === payrollId && a.period === selectedPeriod);

		const isAssessed = assessedComps.length > 0;
		const gapsCount = assessedComps.filter((a: any) => a.gap < 0).length;
		const qualifiedCount = assessedComps.filter((a: any) => a.gap >= 0).length;
		const avgScore = isAssessed
			? (assessedComps.reduce((acc: number, curr: any) => acc + Number(curr.actualLevel), 0) / assessedComps.length).toFixed(1)
			: '0';
		const totalRequired = requiredComps.length;
		const assessedCount = assessedComps.length;
		const percent = totalRequired > 0 ? Math.min(100, Math.round((assessedCount / totalRequired) * 100)) : 0;

		return {
			isAssessed,
			totalRequired,
			assessedCount,
			percent,
			gapsCount,
			qualifiedCount,
			avgScore,
			lastDate: assessedComps[0]?.assessmentDate || '-'
		};
	}

	// Filtered Subordinates untuk Panel Kiri
	const filteredSubordinates = $derived.by(() => {
		return allDirectSubordinates.filter((emp: any) => {
			const q = subordinateSearchQuery.trim().toLowerCase();
			const matchSearch = !q ||
				emp.name.toLowerCase().includes(q) ||
				emp.payrollId.toLowerCase().includes(q) ||
				emp.positionTitle.toLowerCase().includes(q);

			const matchPosition = subordinatePositionFilter === 'All' || emp.positionTitle === subordinatePositionFilter;

			const status = getEmployeeAssessmentStatus(emp.payrollId, emp.positionTitle, emp.division);
			let matchStatus = true;
			if (subordinateStatusFilter === 'Unassessed') {
				matchStatus = !status.isAssessed;
			} else if (subordinateStatusFilter === 'Assessed') {
				matchStatus = status.isAssessed;
			}

			return matchSearch && matchPosition && matchStatus;
		});
	});

	// State Karyawan Aktif yang Sedang Dinilai di Panel Kanan
	let selectedEmployeePayrollId = $state('');

	$effect(() => {
		if (filteredSubordinates.length > 0) {
			if (!selectedEmployeePayrollId || !filteredSubordinates.some((e: any) => e.payrollId === selectedEmployeePayrollId)) {
				selectedEmployeePayrollId = filteredSubordinates[0].payrollId;
			}
		} else {
			selectedEmployeePayrollId = '';
		}
	});

	const selectedEmployee = $derived.by(() => {
		return allDirectSubordinates.find((e: any) => e.payrollId === selectedEmployeePayrollId) || null;
	});

	// Daftar Standar Kompetensi untuk Karyawan Terpilih (Mencocokkan Jabatan & Divisi dengan Fallback)
	const selectedEmployeeCompetencies = $derived.by(() => {
		if (!selectedEmployee) return [];
		const posLower = selectedEmployee.positionTitle.toLowerCase();
		const divLower = (selectedEmployee.division || selectedEmployee.department || '').toLowerCase();

		let matched = jobStandards.filter((s: any) => {
			if (s.positionTitle.toLowerCase() !== posLower) return false;
			return divLower ? (s.division || s.department || '').toLowerCase() === divLower : true;
		});

		// Fallback ke standar jabatan umum jika belum ada standar spesifik divisi
		if (matched.length === 0) {
			matched = jobStandards.filter((s: any) => s.positionTitle.toLowerCase() === posLower);
		}

		// De-duplikasi berdasarkan competencyCode agar tidak ada unit kompetensi ganda
		const uniqueMap = new Map<string, any>();
		for (const item of matched) {
			const code = item.competencyCode || item.code || item.id;
			if (code && !uniqueMap.has(code)) {
				uniqueMap.set(code, item);
			}
		}

		return Array.from(uniqueMap.values());
	});

	// Kelompokkan Kompetensi Berdasarkan Aspek
	const coreCompetencies = $derived.by(() => {
		return selectedEmployeeCompetencies.filter((c: any) => c.competencyAspect === 'Core Competency');
	});

	const behavioralCompetencies = $derived.by(() => {
		return selectedEmployeeCompetencies.filter((c: any) => c.competencyAspect === 'Behavioral Competency');
	});

	const technicalCompetencies = $derived.by(() => {
		return selectedEmployeeCompetencies.filter((c: any) =>
			c.competencyAspect === 'Technical Competency' ||
			(c.competencyAspect !== 'Core Competency' && c.competencyAspect !== 'Behavioral Competency')
		);
	});

	// Rating & Notes State (Safe Reactive Maps)
	let ratingsMap = $state<Record<string, number>>({});
	let notesMap = $state<Record<string, string>>({});
	let generalNotes = $state('Penilaian berkala bawahan langsung mengacu pada pengamatan kondisi nyata di lapangan.');

	function getRating(payrollId: string, compCode: string): number {
		const key = `${payrollId}_${compCode}`;
		if (ratingsMap[key] !== undefined) {
			return ratingsMap[key];
		}
		const existing = existingAssessments.find(
			(a: any) => a.payrollId === payrollId && a.competencyCode === compCode && a.period === selectedPeriod
		);
		if (existing) {
			return existing.actualLevel;
		}
		return 0; // 0 = belum dipilih oleh penilai
	}

	function setRating(payrollId: string, compCode: string, level: number) {
		ratingsMap[`${payrollId}_${compCode}`] = level;
	}

	function getNote(payrollId: string, compCode: string): string {
		const key = `${payrollId}_${compCode}`;
		if (notesMap[key] !== undefined) {
			return notesMap[key];
		}
		const existing = existingAssessments.find(
			(a: any) => a.payrollId === payrollId && a.competencyCode === compCode && a.period === selectedPeriod
		);
		return existing?.notes || '';
	}

	function setNote(payrollId: string, compCode: string, text: string) {
		notesMap[`${payrollId}_${compCode}`] = text;
	}

	function resetRatingsForSelected() {
		if (!selectedEmployee) return;
		selectedEmployeeCompetencies.forEach((c: any) => {
			delete ratingsMap[`${selectedEmployee.payrollId}_${c.competencyCode}`];
			delete notesMap[`${selectedEmployee.payrollId}_${c.competencyCode}`];
		});
	}

	function getLevelDescription(compCode: string, lvl: number): string {
		const compObj = competencyLibrary.find((l: any) => l.code === compCode);
		const ind = compObj?.levelIndicators?.find((i: any) => i.level === lvl || Number(i.level) === lvl);
		if (ind && ind.desc && ind.desc.trim()) {
			return ind.desc.trim();
		}
		const defaultLabels: Record<number, string> = {
			1: 'Pemahaman konsep dasar & SOP operasional rutin dengan supervisi langsung.',
			2: 'Pelaksanaan tugas secara mandiri sesuai standar mutu tanpa pengawasan konstan.',
			3: 'Kemampuan pemecahan masalah (troubleshooting), adaptif terhadap situasi kerja dan kendala operasional.',
			4: 'Mampu membimbing/mentoring rekan kerja, mengontrol kepatuhan sistem, dan koordinasi tim.',
			5: 'Ahli / rujukan strategis organisasi, mampu melakukan optimasi sistemik dan inovasi berkelanjutan.'
		};
		return defaultLabels[lvl] || `Indikator perilaku level ${lvl}`;
	}

	function getLevelLabel(lvl: number): string {
		const labels: Record<number, string> = {
			1: 'Dasar',
			2: 'Mandiri',
			3: 'Kompeten',
			4: 'Mahir',
			5: 'Ahli'
		};
		return labels[lvl] || `Level ${lvl}`;
	}

	// Modal Rubrik Indikator Level 1-5
	let isRubricModalOpen = $state(false);
	let selectedCompForRubric = $state<any>(null);

	function openRubricModal(comp: any, aspectTitle?: string) {
		const indicators = [1, 2, 3, 4, 5].map((lvl) => ({
			level: lvl,
			desc: getLevelDescription(comp.competencyCode, lvl)
		}));
		selectedCompForRubric = {
			code: comp.competencyCode,
			name: comp.competencyName,
			aspect: aspectTitle || comp.competencyAspect || 'Kompetensi Jabatan',
			levelIndicators: indicators
		};
		isRubricModalOpen = true;
	}

	// Tab View State: 6 Tab Penilaian Atasan (Asesmen Tahunan di Nomor 1 sebagai Tab Utama)
	let activeViewTab = $state<'annual' | 'history' | 'training_requests' | 'post_training_l4_pre' | 'post_training_l3' | 'post_training_l4_post'>('annual');

	// Data Evaluasi Pasca-Training Kirkpatrick (Level 3 & Level 4)
	const postTrainingEvals = $derived((data as any).postTrainingEvals || []);
	const trainingRequests = $derived((data as any).trainingRequests || []);

	// State Usulan Pelatihan Tim oleh Atasan
	let requestSearchQuery = $state('');
	let requestStatusFilter = $state<'All' | 'PENDING' | 'APPROVED' | 'HOLD'>('All');
	let isTrainingRequestModalOpen = $state(false);
	let requestFormDept = $state('');
	let requestFormTitle = $state('');
	let requestFormCategory = $state('Technical Competency');
	let requestFormUrgency = $state<'NORMAL' | 'HIGH' | 'CRITICAL'>('NORMAL');
	let requestFormEstimatedParticipants = $state(5);
	let requestFormTargetDate = $state('');
	let requestFormJustification = $state('');

	function openCreateTrainingRequestModal(prefill?: { title?: string; dept?: string; justification?: string }) {
		requestFormDept = prefill?.dept || currentAssessor?.department || 'Operations';
		requestFormTitle = prefill?.title || '';
		requestFormCategory = 'Technical Competency';
		requestFormUrgency = 'NORMAL';
		requestFormEstimatedParticipants = 5;
		requestFormTargetDate = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
		requestFormJustification = prefill?.justification || '';
		isTrainingRequestModalOpen = true;
	}

	const myTrainingRequests = $derived.by(() => {
		return trainingRequests.filter((r: any) => {
			const assessorName = currentAssessor?.name || '';
			const currentUserName = currentUser?.nama_karyawan || currentUser?.name || '';
			
			// Jika HR/Admin dalam lingkup 'all', tampilkan seluruh usulan se-perusahaan
			const matchAuthor = (isAdmin && hrScopeFilter === 'all')
				? true
				: (!assessorName || r.requestedBy === assessorName || r.requestedBy === currentUserName || r.deptName === currentAssessor?.department);

			const q = requestSearchQuery.trim().toLowerCase();
			const matchSearch = !q || r.trainingTitle.toLowerCase().includes(q) || r.id.toLowerCase().includes(q) || r.deptName.toLowerCase().includes(q);
			const matchStatus = requestStatusFilter === 'All' || r.status === requestStatusFilter;
			return matchAuthor && matchSearch && matchStatus;
		});
	});

	const myPendingRequestsCount = $derived(
		trainingRequests.filter((r: any) => {
			const assessorName = currentAssessor?.name || '';
			const currentUserName = currentUser?.nama_karyawan || currentUser?.name || '';
			const matchAuthor = (isAdmin && hrScopeFilter === 'all')
				? true
				: (!assessorName || r.requestedBy === assessorName || r.requestedBy === currentUserName || r.deptName === currentAssessor?.department);
			return matchAuthor && r.status === 'PENDING';
		}).length
	);

	const assessorDirectSubordinateIds = $derived(
		new Set(allDirectSubordinates.map((e: any) => e.payrollId))
	);

	const subordinatePostTrainingEvals = $derived.by(() => {
		if (isAdmin && hrScopeFilter === 'all') {
			return postTrainingEvals;
		}
		if (allDirectSubordinates.length === 0) return postTrainingEvals;
		return postTrainingEvals.filter((e: any) => assessorDirectSubordinateIds.has(e.payrollId));
	});

	const todayDateStr = new Date().toISOString().split('T')[0];

	// Level 3: Evaluasi Sikap & Perilaku (Kirkpatrick Level 3: Behavior - Fase H+3 Bulan)
	const l3ReadyEvals = $derived(
		subordinatePostTrainingEvals.filter(
			(e: any) => e.l3Status === 'PENDING' && (!e.dueDate || e.dueDate <= todayDateStr)
		)
	);
	const l3UpcomingEvals = $derived(
		subordinatePostTrainingEvals.filter(
			(e: any) => e.l3Status === 'PENDING' && e.dueDate && e.dueDate > todayDateStr
		)
	);
	const l3CompletedEvals = $derived(
		subordinatePostTrainingEvals.filter((e: any) => e.l3Status === 'COMPLETED')
	);
	const l3ReadyCount = $derived(l3ReadyEvals.length);

	// 15 Butir Pertanyaan Level 3 (Behavior) sesuai Master Spreadsheet
	const l3BehaviorQuestions = [
		{
			aspect: 'Sikap & Perilaku',
			description: 'Atasan melakukan evaluasi sikap & perilaku terhadap peserta pelatihan pasca mengikuti pelatihan',
			items: [
				{ id: 'b1', label: 'Pengendalian Emosi' },
				{ id: 'b2', label: 'Penghormatan/Penghargaan kepada atasan/Rekan/bawahan' },
				{ id: 'b3', label: 'Semangat tertib dan disiplin' },
				{ id: 'b4', label: 'Kerjasama dan interaksi interpersonal' },
				{ id: 'b5', label: 'Tanggung jawab terhadap tugas' }
			]
		},
		{
			aspect: 'Pengetahuan',
			description: 'Atasan melakukan evaluasi terhadap peningkatan pengetahuan peserta training paska melakukan pelatihan',
			items: [
				{ id: 'k1', label: 'Penambahan pengetahuan pada bagian yang dilatihkan' },
				{ id: 'k2', label: 'Kemampuan menganalisa dan memandang masalah' },
				{ id: 'k3', label: 'Proses dan kualitas pengambilan keputusan / penyelesaian masalah' },
				{ id: 'k4', label: 'Gagasan dan semangat perbaikan pada fungsinya' },
				{ id: 'k5', label: 'Kepercayaan diri karena pengetahuan yang dimiliki' }
			]
		},
		{
			aspect: 'Keterampilan',
			description: 'Atasan melakukan evaluasi kepada peserta pelatihan terhadap peningkatan keterampilan paska pelatihan',
			items: [
				{ id: 's1', label: 'Penguasaan proses/prosedur kerja' },
				{ id: 's2', label: 'Penggunaan sarana/prasarana' },
				{ id: 's3', label: 'Kualitas hasil pekerjaan' },
				{ id: 's4', label: 'Kecepatan penyelesaian pekerjaan' },
				{ id: 's5', label: 'Kreatifitas dalam penyelesaian pekerjaan' }
			]
		}
	];

	const l3LikertOptions = [
		{ value: 1, label: '1: Tidak Lebih Baik', desc: 'Belum ada perubahan' },
		{ value: 2, label: '2: Sedikit Berubah', desc: 'Sedikit perbaikan' },
		{ value: 3, label: '3: Lebih Baik', desc: 'Peningkatan nyata' }
	];

	// Level 4 Pre-Test: Baseline 3 Bulan Sebelum Training (SLA 10 Hari Pasca-Training)
	const l4PrePendingEvals = $derived(
		subordinatePostTrainingEvals.filter((e: any) => e.l4PreStatus === 'PENDING')
	);
	const l4PreCompletedEvals = $derived(
		subordinatePostTrainingEvals.filter((e: any) => e.l4PreStatus === 'COMPLETED')
	);
	const l4PrePendingCount = $derived(l4PrePendingEvals.length);

	function getPreRemainingDays(dueDateStr: string): { days: number; isOverdue: boolean } {
		if (!dueDateStr) return { days: 0, isOverdue: false };
		const due = new Date(dueDateStr).getTime();
		const now = new Date(todayDateStr).getTime();
		const diffDays = Math.round((due - now) / (1000 * 60 * 60 * 24));
		return {
			days: Math.abs(diffDays),
			isOverdue: diffDays < 0
		};
	}

	// ══════════════════════════════════════════════════════════════════════════════
	// MASTER DATA PEDOMAN PENILAIAN LEVEL 4 (STANDAR SPREADSHEET BCS)
	// ══════════════════════════════════════════════════════════════════════════════
	interface L4PedomanOption {
		score: number;
		category: string;
		range: string;
		badgeClass: string;
	}

	type L4RuleType = 'increase' | 'decrease' | 'decrease_standard' | 'decrease_yellow' | 'decrease_green';

	interface L4PedomanOption {
		score: number;
		category: string;
		range: string;
		badgeClass: string;
	}

	const l4PedomanRules: Record<string, L4PedomanOption[]> = {
		increase: [
			{ score: 1, category: 'Menurun signifikan', range: '0-3 Kejadian', badgeClass: 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30' },
			{ score: 2, category: 'Menurun', range: '4-6 Kejadian', badgeClass: 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30' },
			{ score: 3, category: 'Tidak berubah', range: '7-9 Kejadian', badgeClass: 'bg-slate-500/15 text-slate-600 dark:text-slate-400 border-slate-500/30' },
			{ score: 4, category: 'Meningkat', range: '10-12 Kejadian', badgeClass: 'bg-teal-500/15 text-teal-600 dark:text-teal-400 border-teal-500/30' },
			{ score: 5, category: 'Meningkat signifikan', range: '> 13 Kejadian', badgeClass: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30' }
		],
		decrease: [
			{ score: 1, category: 'Meningkat signifikan', range: '> 13 Kejadian', badgeClass: 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30' },
			{ score: 2, category: 'Meningkat', range: '10-12 Kejadian', badgeClass: 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30' },
			{ score: 3, category: 'Tidak berubah', range: '7-9 Kejadian', badgeClass: 'bg-slate-500/15 text-slate-600 dark:text-slate-400 border-slate-500/30' },
			{ score: 4, category: 'Menurun', range: '4-6 Kejadian', badgeClass: 'bg-teal-500/15 text-teal-600 dark:text-teal-400 border-teal-500/30' },
			{ score: 5, category: 'Menurun signifikan', range: '0-3 Kejadian', badgeClass: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30' }
		],
		decrease_standard: [
			{ score: 1, category: 'Meningkat signifikan', range: '> 13 Kejadian', badgeClass: 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30' },
			{ score: 2, category: 'Meningkat', range: '10-12 Kejadian', badgeClass: 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30' },
			{ score: 3, category: 'Tidak berubah', range: '7-9 Kejadian', badgeClass: 'bg-slate-500/15 text-slate-600 dark:text-slate-400 border-slate-500/30' },
			{ score: 4, category: 'Menurun', range: '4-6 Kejadian', badgeClass: 'bg-teal-500/15 text-teal-600 dark:text-teal-400 border-teal-500/30' },
			{ score: 5, category: 'Menurun signifikan', range: '0-3 Kejadian', badgeClass: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30' }
		],
		decrease_yellow: [
			{ score: 1, category: 'Sangat Sering', range: '> 13 Kejadian', badgeClass: 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30' },
			{ score: 2, category: 'Sering', range: '10-12 Kejadian', badgeClass: 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30' },
			{ score: 3, category: 'Kadang-kadang', range: '7-9 Kejadian', badgeClass: 'bg-slate-500/15 text-slate-600 dark:text-slate-400 border-slate-500/30' },
			{ score: 4, category: 'Jarang', range: '4-6 Kejadian', badgeClass: 'bg-teal-500/15 text-teal-600 dark:text-teal-400 border-teal-500/30' },
			{ score: 5, category: 'Sangat Jarang', range: '0-3 Kejadian', badgeClass: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30' }
		],
		decrease_green: [
			{ score: 1, category: 'Lebih Lambat', range: '> 13 Kejadian', badgeClass: 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30' },
			{ score: 2, category: 'Lambat', range: '10-12 Kejadian', badgeClass: 'bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30' },
			{ score: 3, category: 'Tidak berubah', range: '7-9 Kejadian', badgeClass: 'bg-slate-500/15 text-slate-600 dark:text-slate-400 border-slate-500/30' },
			{ score: 4, category: 'Cepat', range: '4-6 Kejadian', badgeClass: 'bg-teal-500/15 text-teal-600 dark:text-teal-400 border-teal-500/30' },
			{ score: 5, category: 'Lebih Cepat', range: '0-3 Kejadian', badgeClass: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30' }
		]
	};

	function getL4Option(ruleTypeOrDir: string, score: number | string | undefined | null): L4PedomanOption | undefined {
		if (score === undefined || score === null || score === '') return undefined;
		const num = Number(score);
		if (isNaN(num) || num < 1 || num > 5) return undefined;
		const list = l4PedomanRules[ruleTypeOrDir] || l4PedomanRules['decrease_standard'] || l4PedomanRules['decrease'];
		return list?.find((o) => o.score === num);
	}

	// Definisi 4 Kategori Skill Level 4 Pre-Test sesuai Master Spreadsheet
	interface L4MetricDefinition {
		id: string;
		label: string;
		unit: string;
		direction: 'increase' | 'decrease';
		ruleType: L4RuleType;
		descPre: string;
		descPost: string;
	}

	interface SkillCategoryDefinition {
		label: string;
		icon: string;
		badgeColor: string;
		description: string;
		metrics: L4MetricDefinition[];
	}

	const preSkillCategoryDefinitions: Record<string, SkillCategoryDefinition> = {
		'Technical Skill': {
			label: 'Technical Skill',
			icon: 'engineering',
			badgeColor: 'bg-blue-500/10 text-blue-600 border-blue-500/20',
			description: 'Keterampilan operasional & teknis sesuai fungsi jabatan.',
			metrics: [
				{
					id: 'p1',
					label: 'Waktu Penyelesaian Pekerjaan Teknis (Jam)',
					unit: 'Jam',
					direction: 'decrease',
					ruleType: 'decrease_green',
					descPre: 'Total waktu yang dibutuhkan untuk menyelesaikan satu jenis pekerjaan teknis yang sama dan relevan dengan materi pelatihan dan sesuai SOP, dalam 3 bulan sebelum mengikuti pelatihan.',
					descPost: 'Total waktu yang dibutuhkan untuk menyelesaikan satu jenis pekerjaan teknis yang sama dan relevan dengan materi pelatihan, sesuai SOP, dalam 3 bulan terakhir'
				},
				{
					id: 'p2',
					label: 'Error / Rework Teknis (Jumlah Kejadian)',
					unit: 'Kejadian',
					direction: 'decrease',
					ruleType: 'decrease_yellow',
					descPre: 'Jumlah kesalahan teknis atau pekerjaan ulang yang terjadi pada pekerjaan yang berkaitan dengan materi pelatihan, dalam 3 bulan sebelum mengikuti pelatihan.',
					descPost: 'Jumlah kesalahan teknis atau pekerjaan ulang yang terjadi pada pekerjaan yang berkaitan dengan materi pelatihan, dalam 3 bulan terakhir.'
				},
				{
					id: 'p3',
					label: 'Penerapan Materi Teknis Pelatihan (Jumlah Penerapan)',
					unit: 'Penerapan',
					direction: 'increase',
					ruleType: 'increase',
					descPre: 'Jumlah penerapan pengetahuan atau keterampilan teknis yang relevan dengan materi pelatihan dalam pelaksanaan pekerjaan sehari-hari, dalam 3 bulan sebelum mengikuti pelatihan.',
					descPost: 'Jumlah penerapan langsung pengetahuan atau keterampilan teknis hasil pelatihan dalam pelaksanaan pekerjaan sehari-hari selama 3 bulan terakhir.'
				},
				{
					id: 'p4',
					label: 'Eskalasi Teknis ke Atasan (Jumlah Kasus)',
					unit: 'Kasus',
					direction: 'decrease',
					ruleType: 'decrease_yellow',
					descPre: 'Jumlah permasalahan teknis terkait materi pelatihan yang membutuhkan bantuan atasan akibat keterbatasan kemampuan karyawan dalam penyelesaiannya, dalam 3 bulan sebelum mengikuti pelatihan',
					descPost: 'Jumlah permasalahan teknis terkait materi pelatihan yang membutuhkan bantuan atasan akibat keterbatasan kemampuan karyawan dalam penyelesaiannya selama 3 bulan terakhir.'
				}
			]
		},
		'Soft Skill': {
			label: 'Soft Skill',
			icon: 'psychology',
			badgeColor: 'bg-purple-500/10 text-purple-600 border-purple-500/20',
			description: 'Komunikasi, kepemimpinan, kerjasama tim, dan inisiatif personal.',
			metrics: [
				{
					id: 'p1',
					label: 'Keterlambatan Penyelesaian Tugas (Jumlah Kejadian)',
					unit: 'Kejadian',
					direction: 'decrease',
					ruleType: 'decrease_standard',
					descPre: 'Jumlah keterlambatan penyelesaian tugas kerja dalam 3 bulan sebelum mengikuti pelatihan, pada pekerjaan yang relevan dengan materi pelatihan.',
					descPost: 'Jumlah keterlambatan penyelesaian tugas kerja dalam 3 bulan terakhir, setelah penerapan metode atau pendekatan yang diperoleh dari pelatihan.'
				},
				{
					id: 'p2',
					label: 'Komplain Internal (Jumlah)',
					unit: 'Komplain',
					direction: 'decrease',
					ruleType: 'decrease_yellow',
					descPre: 'Jumlah komplain internal terkait sikap kerja, komunikasi, atau cara kerja peserta, dalam 3 bulan sebelum mengikuti pelatihan.',
					descPost: 'Jumlah komplain internal terkait sikap kerja, komunikasi, atau cara kerja peserta dalam 3 bulan terakhir.'
				},
				{
					id: 'p3',
					label: 'Penerapan Soft Skill Hasil Pelatihan (Jumlah Kasus)',
					unit: 'Kasus',
					direction: 'increase',
					ruleType: 'increase',
					descPre: 'Jumlah permasalahan kerja yang berhasil diselesaikan menggunakan kemampuan soft skill yang relevan dengan materi pelatihan, dalam 3 bulan sebelum mengikuti pelatihan.',
					descPost: 'Jumlah permasalahan kerja yang berhasil diselesaikan menggunakan pendekatan atau metode soft skill hasil pelatihan dalam 3 bulan terakhir.'
				},
				{
					id: 'p4',
					label: 'Keputusan Kerja Mandiri (Jumlah Keputusan)',
					unit: 'Keputusan',
					direction: 'increase',
					ruleType: 'increase',
					descPre: 'Jumlah keputusan kerja yang diambil secara mandiri berdasarkan pengetahuan dan kompetensi yang dimiliki, tanpa menunggu instruksi atasan, dalam 3 bulan sebelum mengikuti pelatihan.',
					descPost: 'Jumlah keputusan kerja yang diambil secara mandiri berdasarkan pembelajaran dari pelatihan, tanpa menunggu instruksi atasan, dalam 3 bulan terakhir.'
				}
			]
		},
		'Safety': {
			label: 'Safety (K3)',
			icon: 'health_and_safety',
			badgeColor: 'bg-rose-500/10 text-rose-600 border-rose-500/20',
			description: 'Kepatuhan K3, kesadaran bahaya, dan perlindungan lingkungan kerja.',
			metrics: [
				{
					id: 'p1',
					label: 'Insiden Kerja (Jumlah Kejadian)',
					unit: 'Kejadian',
					direction: 'decrease',
					ruleType: 'decrease_yellow',
					descPre: 'Jumlah kejadian kecelakaan kerja yang melibatkan peserta, dalam 3 bulan sebelum mengikuti pelatihan.',
					descPost: 'Jumlah kejadian kecelakaan kerja yang melibatkan peserta dalam 3 bulan terakhir.'
				},
				{
					id: 'p2',
					label: 'Pelanggaran Prosedur Safety (Jumlah)',
					unit: 'Pelanggaran',
					direction: 'decrease',
					ruleType: 'decrease_yellow',
					descPre: 'Jumlah pelanggaran terhadap prosedur keselamatan kerja, dalam 3 bulan sebelum mengikuti pelatihan.',
					descPost: 'Jumlah pelanggaran terhadap prosedur keselamatan kerja dalam 3 bulan terakhir, setelah penerapan materi safety hasil pelatihan.'
				},
				{
					id: 'p3',
					label: 'Pelaporan Potensi Bahaya (Jumlah Laporan)',
					unit: 'Laporan',
					direction: 'increase',
					ruleType: 'increase',
					descPre: 'Jumlah laporan potensi bahaya atau risiko kerja yang disampaikan sebagai bentuk penerapan pemahaman keselamatan kerja, dalam 3 bulan sebelum mengikuti pelatihan.',
					descPost: 'Jumlah laporan potensi bahaya atau risiko kerja yang disampaikan sebagai bentuk penerapan pemahaman safety hasil pelatihan dalam 3 bulan terakhir.'
				},
				{
					id: 'p4',
					label: 'Keputusan Safety Mandiri (Jumlah Keputusan)',
					unit: 'Keputusan',
					direction: 'increase',
					ruleType: 'increase',
					descPre: 'Jumlah keputusan keselamatan kerja yang diambil secara mandiri oleh peserta berdasarkan pengetahuan keselamatan kerja yang dimiliki, tanpa menunggu instruksi atasan, dalam 3 bulan sebelum mengikuti pelatihan.',
					descPost: 'Jumlah keputusan keselamatan kerja yang diambil secara mandiri oleh peserta berdasarkan pengetahuan safety dari pelatihan, dalam 3 bulan terakhir, tanpa menunggu instruksi atasan.'
				}
			]
		},
		'Hard Skill': {
			label: 'Hard Skill',
			icon: 'precision_manufacturing',
			badgeColor: 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20',
			description: 'Kecepatan, akurasi, dan kapabilitas penanganan peralatan/sistem.',
			metrics: [
				{
					id: 'p1',
					label: 'Produktivitas Penyelesaian Pekerjaan Teknis',
					unit: 'Output',
					direction: 'increase',
					ruleType: 'increase',
					descPre: 'Berapa jumlah pekerjaan/output yang dapat diselesaikan oleh karyawan dalam periode kerja yang sama, dalam 3 bulan sebelum mengikuti pelatihan?',
					descPost: 'Berapa jumlah pekerjaan/output yang dapat diselesaikan oleh karyawan dalam periode kerja yang sama, dalam kurun waktu 3 bulan terakhir?'
				},
				{
					id: 'p2',
					label: 'Waktu Penyelesaian Pekerjaan Teknis (Menit)',
					unit: 'Menit',
					direction: 'decrease',
					ruleType: 'decrease_green',
					descPre: 'Berapa rata-rata waktu yang dibutuhkan untuk menyelesaikan satu pekerjaan/output, dalam 3 bulan sebelum mengikuti pelatihan?',
					descPost: 'Berapa rata-rata waktu yang dibutuhkan untuk menyelesaikan satu pekerjaan/output, dalam kurun waktu 3 bulan terakhir?'
				},
				{
					id: 'p3',
					label: 'Kualitas & Akurasi Hasil Kerja',
					unit: 'Kejadian',
					direction: 'decrease',
					ruleType: 'decrease_yellow',
					descPre: 'Berapa kali ditemukan kesalahan teknis pada hasil pekerjaan karyawan yang memerlukan perbaikan/rework, dalam 3 bulan sebelum mengikuti pelatihan?',
					descPost: 'Berapa kali ditemukan kesalahan teknis pada hasil pekerjaan karyawan yang memerlukan perbaikan/rework, dalam 3 bulan terakhir?'
				},
				{
					id: 'p4',
					label: 'Pemecahan Masalah Teknis',
					unit: 'Kasus',
					direction: 'decrease',
					ruleType: 'decrease_yellow',
					descPre: 'Berapa kali terjadi masalah/kendala teknis dalam pekerjaan karyawan yang memerlukan bantuan atau intervensi dari atasan/rekan kerja, dalam 3 bulan sebelum mengikuti pelatihan? ',
					descPost: 'Berapa kali terjadi masalah/kendala teknis dalam pekerjaan karyawan yang memerlukan bantuan atau intervensi dari atasan/rekan kerja, dalam kurun waktu 3 bulan terakhir?'
				}
			]
		}
	};

	// Modal State Level 4 Pre-Test
	let isL4PreModalOpen = $state(false);
	let selectedL4PreEval = $state<any>(null);
	let l4PreSkillCategory = $state<'Technical Skill' | 'Soft Skill' | 'Safety' | 'Hard Skill'>('Technical Skill');
	let l4PreMetrics = $state<Record<string, number | string>>({
		p1: '',
		p2: '',
		p3: '',
		p4: ''
	});
	let l4PreNotes = $state('');

	function openL4PreModal(item: any) {
		selectedL4PreEval = item;
		let cat: 'Technical Skill' | 'Soft Skill' | 'Safety' | 'Hard Skill' = 'Technical Skill';
		if (item.l4PreSkillCategory && preSkillCategoryDefinitions[item.l4PreSkillCategory as keyof typeof preSkillCategoryDefinitions]) {
			cat = item.l4PreSkillCategory;
		} else if (item.courseCategory?.toUpperCase().includes('SAFETY') || item.courseCategory?.toUpperCase().includes('K3')) {
			cat = 'Safety';
		} else if (item.courseCategory?.toUpperCase().includes('SOFT') || item.courseCategory?.toUpperCase().includes('LEADERSHIP')) {
			cat = 'Soft Skill';
		} else if (item.courseCategory?.toUpperCase().includes('HARD') || item.courseCategory?.toUpperCase().includes('MACHINE')) {
			cat = 'Hard Skill';
		}
		l4PreSkillCategory = cat;

		const m = item.l4PreMetrics || {};
		l4PreMetrics = {
			p1: m.p1 !== undefined && m.p1 !== null ? m.p1 : '',
			p2: m.p2 !== undefined && m.p2 !== null ? m.p2 : '',
			p3: m.p3 !== undefined && m.p3 !== null ? m.p3 : '',
			p4: m.p4 !== undefined && m.p4 !== null ? m.p4 : ''
		};
		l4PreNotes = item.l4PreNotes || '';
		isL4PreModalOpen = true;
	}

	// Level 4 Post-Test: Evaluasi Dampak Bisnis H+3 Bulan
	const l4ReadyEvals = $derived(
		subordinatePostTrainingEvals.filter(
			(e: any) => e.l4Status === 'PENDING' && (!e.dueDate || e.dueDate <= todayDateStr)
		)
	);
	const l4UpcomingEvals = $derived(
		subordinatePostTrainingEvals.filter(
			(e: any) => e.l4Status === 'PENDING' && e.dueDate && e.dueDate > todayDateStr
		)
	);
	const l4CompletedEvals = $derived(
		subordinatePostTrainingEvals.filter((e: any) => e.l4Status === 'COMPLETED')
	);
	const l4ReadyCount = $derived(l4ReadyEvals.length);

	// Modal State Level 3 (Behavior 15 Butir Skala 1-3)
	let isL3ModalOpen = $state(false);
	let selectedL3Eval = $state<any>(null);
	let l3AnswersMap = $state<Record<string, number>>({});
	let l3Feedback = $state('');

	function openL3Modal(item: any) {
		selectedL3Eval = item;
		const initial: Record<string, number> = {};
		const existing = item.l3Answers || {};
		l3BehaviorQuestions.forEach((grp) => {
			grp.items.forEach((q) => {
				initial[q.id] = existing[q.id] ? Number(existing[q.id]) : 3;
			});
		});
		l3AnswersMap = initial;
		l3Feedback = item.l3Feedback || item.l3Notes || '';
		isL3ModalOpen = true;
	}

	// Modal State Level 4 Post-Test (Dampak 3 Bulan - Komparasi Before vs After)
	let isL4ModalOpen = $state(false);
	let selectedL4Eval = $state<any>(null);
	let l4PostSkillCategory = $state<'Technical Skill' | 'Soft Skill' | 'Safety' | 'Hard Skill'>('Technical Skill');
	let l4PostMetrics = $state<Record<string, number | string>>({
		p1: '',
		p2: '',
		p3: '',
		p4: ''
	});
	let l4PostNotes = $state('');

	function openL4Modal(item: any) {
		selectedL4Eval = item;
		let cat: 'Technical Skill' | 'Soft Skill' | 'Safety' | 'Hard Skill' = 'Technical Skill';
		if (item.l4PreSkillCategory && preSkillCategoryDefinitions[item.l4PreSkillCategory as keyof typeof preSkillCategoryDefinitions]) {
			cat = item.l4PreSkillCategory;
		} else if (item.courseCategory) {
			const c = item.courseCategory.toLowerCase();
			if (c.includes('soft')) cat = 'Soft Skill';
			else if (c.includes('safety') || c.includes('k3')) cat = 'Safety';
			else if (c.includes('hard') || c.includes('operasional')) cat = 'Hard Skill';
		}
		l4PostSkillCategory = cat;

		const m = item.l4PostMetrics || {};
		l4PostMetrics = {
			p1: m.p1 !== undefined && m.p1 !== null ? m.p1 : '',
			p2: m.p2 !== undefined && m.p2 !== null ? m.p2 : '',
			p3: m.p3 !== undefined && m.p3 !== null ? m.p3 : '',
			p4: m.p4 !== undefined && m.p4 !== null ? m.p4 : ''
		};
		l4PostNotes = item.l4PostNotes || item.l4Notes || '';
		isL4ModalOpen = true;
	}

	function getDaysRemaining(dueDateStr: string): number {
		if (!dueDateStr) return 0;
		const due = new Date(dueDateStr).getTime();
		const now = new Date().getTime();
		const diff = Math.ceil((due - now) / (1000 * 60 * 60 * 24));
		return diff > 0 ? diff : 0;
	}

	// History Search Query
	let historySearchQuery = $state('');
	let historyPeriodFilter = $state('All');

	const filteredHistory = $derived.by(() => {
		return existingAssessments.filter((item: any) => {
			const q = historySearchQuery.trim().toLowerCase();
			const matchSearch = !q ||
				item.employeeName.toLowerCase().includes(q) ||
				item.payrollId.toLowerCase().includes(q) ||
				item.competencyName.toLowerCase().includes(q) ||
				item.competencyCode.toLowerCase().includes(q) ||
				item.positionTitle.toLowerCase().includes(q);

			const matchPeriod = historyPeriodFilter === 'All' || item.period === historyPeriodFilter;
			return matchSearch && matchPeriod;
		});
	});

	function exportAssessmentHistoryCSV() {
		const headers = [
			'No',
			'Periode Asesmen',
			'Payroll ID (NIK)',
			'Nama Karyawan',
			'Posisi Jabatan',
			'Kode Kompetensi',
			'Nama Kompetensi',
			'Nilai Diberikan (Actual Level)',
			'Catatan Observasi Khusus',
			'Nama Asesor / Atasan',
			'Tanggal Penilaian'
		];
		const rows = filteredHistory.map((a: any, idx: number) => [
			idx + 1,
			`"${a.period || '-'}"`,
			`"${a.payrollId || '-'}"`,
			`"${(a.employeeName || '').replace(/"/g, '""')}"`,
			`"${(a.positionTitle || '').replace(/"/g, '""')}"`,
			`"${a.competencyCode || '-'}"`,
			`"${(a.competencyName || '').replace(/"/g, '""')}"`,
			Number(a.actualLevel || 0),
			`"${(a.notes || '-').replace(/"/g, '""')}"`,
			`"${(a.assessorName || '-').replace(/"/g, '""')}"`,
			`"${a.assessmentDate || '-'}"`
		]);

		const csvContent = '\uFEFF' + [headers.join(','), ...rows.map((r) => r.join(','))].join('\r\n');
		const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
		const url = URL.createObjectURL(blob);
		const link = document.createElement('a');
		link.setAttribute('href', url);
		link.setAttribute('download', `Riwayat_Evaluasi_Kompetensi_BCS_${new Date().toISOString().split('T')[0]}.csv`);
		document.body.appendChild(link);
		link.click();
		document.body.removeChild(link);
		notifySuccess('Laporan Diunduh', 'Riwayat evaluasi kompetensi berhasil diekspor ke format Excel/CSV.');
	}

	// Derived metrics untuk Progress Tim & Realtime Evaluasi Karyawan Terpilih (Blind Assessment)
	const totalTeam = $derived(allDirectSubordinates.length);
	const assessedTeamCount = $derived(
		allDirectSubordinates.filter((e: any) => getEmployeeAssessmentStatus(e.payrollId, e.positionTitle).isAssessed).length
	);

	const selectedEmployeeRatings = $derived(
		selectedEmployee
			? selectedEmployeeCompetencies.map((c: any) => getRating(selectedEmployee.payrollId, c.competencyCode))
			: []
	);
	const selectedEmployeeAssessedRatings = $derived(
		selectedEmployeeRatings.filter((r: number) => r > 0)
	);
	const selectedEmployeeAvg = $derived(
		selectedEmployeeAssessedRatings.length
			? (selectedEmployeeAssessedRatings.reduce((a: number, b: number) => a + b, 0) / selectedEmployeeAssessedRatings.length).toFixed(1)
			: '0.0'
	);
	const selectedEmployeeAssessedCount = $derived(
		selectedEmployeeAssessedRatings.length
	);
	const selectedEmployeeGapsCount = $derived(
		selectedEmployee
			? selectedEmployeeCompetencies.filter((c: any) => {
					const r = getRating(selectedEmployee.payrollId, c.competencyCode);
					return r > 0 && r < Number(c.requiredLevel);
			  }).length
			: 0
	);
	const selectedEmployeeIsComplete = $derived(
		selectedEmployeeCompetencies.length > 0 && selectedEmployeeAssessedCount === selectedEmployeeCompetencies.length
	);
</script>

<div class="space-y-6">
	<!-- ═══════════════════════════════════════════════════════════════════ -->
	<!-- PAGE HEADER: IDENTITAS & ASESOR AKTIF                                -->
	<!-- ═══════════════════════════════════════════════════════════════════ -->
	<div class="p-6 rounded-3xl bg-surface border border-slate-200/80 dark:border-slate-800/80 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
		<div class="flex items-center gap-3.5">
			<div class="w-12 h-12 rounded-2xl bg-primary/10 text-primary flex items-center justify-center font-bold shrink-0">
				<span class="material-symbols-outlined text-2xl">fact_check</span>
			</div>
			<div>
				<div class="flex items-center gap-2">
					<h2 class="text-xl font-black text-on-surface tracking-tight">Penilaian Kompetensi Tim</h2>
					<span class="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider bg-primary/10 text-primary border border-primary/20">
						Direct Supervisor
					</span>
				</div>
				<p class="text-xs text-on-surface-variant mt-0.5 font-medium leading-relaxed max-w-2xl">
					Evaluasi kemampuan bawahan langsung mengacu pada Standar Jabatan & Kamus Kompetensi PT Buana Centra Swakarsa
				</p>
			</div>
		</div>

		<!-- Kartu Profil Asesor Aktif & Selector Terpadu (Kanan) -->
		{#if currentAssessor}
			<div class="flex items-center gap-3 p-3 rounded-2xl bg-surface-container/80 border border-slate-200/80 dark:border-slate-800/80 self-stretch sm:self-auto shrink-0 shadow-xs">
				<div class="w-10 h-10 rounded-xl bg-gradient-to-tr from-primary to-indigo-600 text-on-primary font-black text-sm flex items-center justify-center shrink-0 shadow-xs">
					{currentAssessor.name.charAt(0)}
				</div>
				<div class="min-w-0 flex-1 sm:min-w-[240px]">
					<div class="flex items-center justify-between gap-2 mb-0.5">
						<span class="text-[10px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1">
							<span class="material-symbols-outlined text-xs text-primary">supervisor_account</span>
							<span>Atasan Penilai</span>
						</span>
						{#if isAdmin}
							<span class="text-[9px] font-black uppercase px-1.5 py-0.5 rounded-md bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">
								Mode HR
							</span>
						{:else}
							<span class="text-[9px] font-black uppercase px-1.5 py-0.5 rounded-md bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
								Sesi Aktif
							</span>
						{/if}
					</div>

					{#if isAdmin}
						<!-- Dropdown Interaktif untuk Admin/HR -->
						<select
							bind:value={selectedAssessorPayrollId}
							class="w-full mt-0.5 px-2.5 py-1.5 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-bold text-on-surface focus:ring-2 focus:ring-primary focus:outline-hidden transition-all shadow-xs"
							title="Pilih Atasan Penilai yang ingin ditinjau"
						>
							{#each activeAssessors as a}
								<option value={a.payrollId}>
									{a.name} — {a.positionTitle} ({a.department}{a.costSalesName ? ` • ${a.costSalesName}` : ''})
								</option>
							{/each}
						</select>
					{:else}
						<!-- Read-only untuk Atasan/Supervisor biasa (Terkunci ke sesi login) -->
						<p class="text-xs font-black text-on-surface truncate leading-tight mt-0.5">{currentAssessor.name}</p>
						<p class="text-[10px] text-slate-500 font-medium truncate">
							{currentAssessor.positionTitle} • {currentAssessor.department}{#if currentAssessor.costSalesName} • {currentAssessor.costSalesName}{/if}
						</p>
					{/if}
				</div>
			</div>
		{/if}
	</div>

	<!-- ═══════════════════════════════════════════════════════════════════ -->
	<!-- SEGMENTED NAVIGATION BAR (TERORGANISIR: TNA UTAMA & KIRKPATRICK)   -->
	<!-- ═══════════════════════════════════════════════════════════════════ -->
	<div class="p-1.5 rounded-2xl bg-surface border border-slate-200/80 dark:border-slate-800/80 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-2 overflow-x-auto">
		<div class="flex items-center gap-1.5 flex-nowrap shrink-0">
			<!-- GRUP 1: TNA & ASESMEN UTAMA -->
			<button
				type="button"
				onclick={() => (activeViewTab = 'annual')}
				class="px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-2 whitespace-nowrap
				{activeViewTab === 'annual'
					? 'bg-primary text-on-primary shadow-xs'
					: 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container'}"
			>
				<span class="material-symbols-outlined text-base">assignment_ind</span>
				<span>1. Asesmen Tahunan</span>
			</button>

			<button
				type="button"
				onclick={() => (activeViewTab = 'history')}
				class="px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-2 whitespace-nowrap
				{activeViewTab === 'history'
					? 'bg-primary text-on-primary shadow-xs'
					: 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container'}"
			>
				<span class="material-symbols-outlined text-base">history</span>
				<span>2. Riwayat Asesmen</span>
			</button>

			<button
				type="button"
				onclick={() => (activeViewTab = 'training_requests')}
				class="px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-2 whitespace-nowrap
				{activeViewTab === 'training_requests'
					? 'bg-primary text-on-primary shadow-xs'
					: 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container'}"
			>
				<span class="material-symbols-outlined text-base">post_add</span>
				<span>3. Usulan Pelatihan Tim</span>
				{#if myPendingRequestsCount > 0}
					<span class="px-1.5 py-0.5 rounded-full text-[9px] font-black bg-amber-500 text-slate-950">
						{myPendingRequestsCount} PENDING
					</span>
				{/if}
			</button>

			<!-- Divider Vertikal Halus -->
			<div class="w-px h-6 bg-slate-200 dark:bg-slate-700 mx-1 hidden md:block"></div>

			<!-- GRUP 2: EVALUASI PASCA-PELATIHAN (KIRKPATRICK) -->
			<button
				type="button"
				onclick={() => (activeViewTab = 'post_training_l4_pre')}
				class="px-3 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap
				{activeViewTab === 'post_training_l4_pre'
					? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900 shadow-xs'
					: 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container'}"
			>
				<span class="material-symbols-outlined text-base">history_edu</span>
				<span>4. Level 4 Pre-Test (10 Hari)</span>
				{#if l4PrePendingCount > 0}
					<span class="px-1.5 py-0.5 rounded-full text-[9px] font-black bg-indigo-500 text-white">
						{l4PrePendingCount}
					</span>
				{/if}
			</button>

			<button
				type="button"
				onclick={() => (activeViewTab = 'post_training_l3')}
				class="px-3 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap
				{activeViewTab === 'post_training_l3'
					? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900 shadow-xs'
					: 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container'}"
			>
				<span class="material-symbols-outlined text-base">psychology</span>
				<span>5. Level 3 Behavior (3 Bulan)</span>
				{#if l3ReadyCount > 0}
					<span class="px-1.5 py-0.5 rounded-full text-[9px] font-black bg-rose-500 text-white">
						{l3ReadyCount}
					</span>
				{/if}
			</button>

			<button
				type="button"
				onclick={() => (activeViewTab = 'post_training_l4_post')}
				class="px-3 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap
				{activeViewTab === 'post_training_l4_post'
					? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900 shadow-xs'
					: 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container'}"
			>
				<span class="material-symbols-outlined text-base">trending_up</span>
				<span>6. Level 4 Post-Test (3 Bulan)</span>
				{#if l4ReadyCount > 0}
					<span class="px-1.5 py-0.5 rounded-full text-[9px] font-black bg-emerald-500 text-white">
						{l4ReadyCount}
					</span>
				{/if}
			</button>
		</div>

		{#if isAdmin}
			<div class="flex items-center gap-1 p-1 rounded-2xl bg-surface-container border border-slate-200/80 dark:border-slate-700/80 text-[11px] font-bold shrink-0 self-end md:self-auto shadow-2xs">
				<span class="text-[10px] text-slate-400 font-bold uppercase tracking-wider px-1.5 hidden sm:inline">Lingkup Data:</span>
				<button
					type="button"
					onclick={() => (hrScopeFilter = 'all')}
					class="px-2.5 py-1 rounded-xl transition-all cursor-pointer flex items-center gap-1 {hrScopeFilter === 'all' ? 'bg-primary text-on-primary shadow-xs' : 'text-slate-500 hover:text-on-surface'}"
					title="Tampilkan seluruh data se-perusahaan"
				>
					<span class="material-symbols-outlined text-xs">domain</span>
					<span>Seluruh Perusahaan</span>
				</button>
				<button
					type="button"
					onclick={() => (hrScopeFilter = 'selected_assessor')}
					class="px-2.5 py-1 rounded-xl transition-all cursor-pointer flex items-center gap-1 {hrScopeFilter === 'selected_assessor' ? 'bg-primary text-on-primary shadow-xs' : 'text-slate-500 hover:text-on-surface'}"
					title="Tampilkan hanya tim atasan penilai terpilih"
				>
					<span class="material-symbols-outlined text-xs">person</span>
					<span>Tim Atasan Terpilih</span>
				</button>
			</div>
		{:else}
			<div class="text-[11px] text-slate-400 font-medium px-2 hidden lg:block whitespace-nowrap">
				Siklus Tertutup TNA & Evaluasi Kirkpatrick BCS
			</div>
		{/if}
	</div>

	{#if activeViewTab === 'annual'}
		<!-- Top Period & Summary Toolbar -->
		<div class="p-4 rounded-3xl bg-surface-container border border-slate-200/60 dark:border-slate-800/60 flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-xs">
			<div class="flex flex-col sm:flex-row sm:items-center gap-3">
				<!-- Periode Penilaian -->
				<div class="space-y-1 w-40">
					<label class="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
						Periode Evaluasi *
					</label>
					<select
						bind:value={selectedPeriod}
						class="w-full px-3 py-2 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-bold text-on-surface focus:ring-2 focus:ring-primary focus:outline-hidden"
					>
						{#each assessmentPeriods as prd}
							<option value={prd}>{prd}</option>
						{/each}
					</select>
				</div>

				<!-- Departemen Kerja -->
				<div class="space-y-1 w-52">
					<label class="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
						Departemen Tim
					</label>
					<div class="px-3 py-2 rounded-xl bg-surface-container-high border border-slate-200 dark:border-slate-800 text-xs font-bold text-on-surface truncate flex items-center gap-1.5">
						<span class="material-symbols-outlined text-sm text-primary">domain</span>
						<span>{currentAssessor?.department || 'General'}</span>
					</div>
				</div>
			</div>

			<!-- Ringkasan Progress Asesmen Tim -->
			<div class="flex items-center gap-3 p-2.5 rounded-2xl bg-surface-container-high/80 border border-slate-200/40 dark:border-slate-800/40">
				<div class="w-10 h-10 rounded-xl bg-emerald-500/10 text-emerald-500 flex items-center justify-center font-black">
					<span class="material-symbols-outlined text-xl">groups</span>
				</div>
				<div>
					<p class="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Progress Tim Periode {selectedPeriod}</p>
					<p class="text-xs font-bold text-on-surface mt-0.5">
						<strong class="text-emerald-500 text-sm font-mono">{assessedTeamCount}</strong> dari {totalTeam} Bawahan Dinilai
					</p>
				</div>
			</div>
		</div>

		<!-- ═══════════════════════════════════════════════════════════════ -->
		<!-- LAYOUT MASTER-DETAIL (2 PANEL BERDAMPINGAN)                     -->
		<!-- ═══════════════════════════════════════════════════════════════ -->
		<div class="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
			
			<!-- ─── PANEL KIRI: DAFTAR BAWAHAN LANGSUNG (col-span-4) ─────── -->
			<div class="lg:col-span-4 lg:sticky lg:top-4 lg:self-start space-y-3 z-10">
				<div class="p-4 rounded-3xl bg-surface-container border border-slate-200/60 dark:border-slate-800/60 flex flex-col max-h-[calc(100vh-2.5rem)] shadow-xs">
					<div class="flex items-center justify-between shrink-0 mb-3">
						<div class="flex items-center gap-1.5">
							<span class="material-symbols-outlined text-sm text-primary">diversity_3</span>
							<h3 class="font-bold text-xs text-on-surface uppercase tracking-wider">Anggota Tim Bawahan</h3>
						</div>
						<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-surface-container-high text-slate-400">
							{filteredSubordinates.length} Orang
						</span>
					</div>

					<!-- Search & Position Filter -->
					<div class="space-y-2 shrink-0 mb-3">
						<div class="relative">
							<span class="material-symbols-outlined absolute left-2.5 top-2 text-slate-400 text-sm">search</span>
							<input
								type="text"
								bind:value={subordinateSearchQuery}
								placeholder="Cari nama atau NIK..."
								class="w-full pl-8 pr-3 py-1.5 rounded-xl bg-surface border border-slate-200 dark:border-slate-700 text-xs text-on-surface outline-none"
							/>
							{#if subordinateSearchQuery}
								<button type="button" onclick={() => (subordinateSearchQuery = '')} class="absolute right-2.5 top-2 text-slate-400 hover:text-slate-600">
									<span class="material-symbols-outlined text-xs">close</span>
								</button>
							{/if}
						</div>

						<!-- Filter Status Chips -->
						<div class="flex items-center gap-1 text-[11px] overflow-x-auto pb-0.5">
							<button
								type="button"
								onclick={() => (subordinateStatusFilter = 'All')}
								class="px-2 py-1 rounded-lg font-bold transition-all cursor-pointer whitespace-nowrap
								{subordinateStatusFilter === 'All' ? 'bg-primary text-on-primary' : 'bg-surface text-slate-400 hover:text-on-surface'}"
							>
								Semua ({allDirectSubordinates.length})
							</button>
							<button
								type="button"
								onclick={() => (subordinateStatusFilter = 'Unassessed')}
								class="px-2 py-1 rounded-lg font-bold transition-all cursor-pointer whitespace-nowrap
								{subordinateStatusFilter === 'Unassessed' ? 'bg-amber-600 text-white' : 'bg-surface text-slate-400 hover:text-amber-500'}"
							>
								Belum ({allDirectSubordinates.filter((e: any) => !getEmployeeAssessmentStatus(e.payrollId, e.positionTitle).isAssessed).length})
							</button>
							<button
								type="button"
								onclick={() => (subordinateStatusFilter = 'Assessed')}
								class="px-2 py-1 rounded-lg font-bold transition-all cursor-pointer whitespace-nowrap
								{subordinateStatusFilter === 'Assessed' ? 'bg-emerald-600 text-white' : 'bg-surface text-slate-400 hover:text-emerald-500'}"
							>
								Selesai ({allDirectSubordinates.filter((e: any) => getEmployeeAssessmentStatus(e.payrollId, e.positionTitle).isAssessed).length})
							</button>
						</div>
					</div>

					<!-- List Kartu Bawahan Langsung (Scroll Internal Mandiri) -->
					<div class="space-y-2 overflow-y-auto pr-1 flex-1 min-h-0">
						{#each filteredSubordinates as emp}
							{@const isSelected = emp.payrollId === selectedEmployeePayrollId}
							{@const status = getEmployeeAssessmentStatus(emp.payrollId, emp.positionTitle)}
							<button
								type="button"
								onclick={() => (selectedEmployeePayrollId = emp.payrollId)}
								class="w-full text-left p-3 rounded-2xl transition-all cursor-pointer border {isSelected
									? 'bg-primary/10 border-primary shadow-xs'
									: 'bg-surface hover:bg-surface-container border-slate-200 dark:border-slate-800'}"
							>
								<div class="flex items-start justify-between gap-2">
									<div class="flex items-center gap-2.5 min-w-0">
										<div class="w-8 h-8 rounded-xl font-black text-xs flex items-center justify-center shrink-0 {isSelected ? 'bg-primary text-on-primary' : 'bg-surface-container-high text-primary'}">
											{emp.name.charAt(0)}
										</div>
										<div class="min-w-0">
											<p class="font-bold text-xs text-on-surface truncate leading-tight">{emp.name}</p>
											<p class="text-[10px] text-slate-400 font-mono mt-0.5">{emp.payrollId}</p>
										</div>
									</div>

									<!-- Badge Status Asesmen -->
									<div class="shrink-0 text-right">
										{#if status.percent === 100}
											<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-black uppercase bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
												<span class="material-symbols-outlined text-[11px]">check_circle</span>
												<span>Selesai</span>
											</span>
										{:else if status.assessedCount > 0}
											<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-black uppercase bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
												<span class="material-symbols-outlined text-[11px]">pending</span>
												<span>{status.assessedCount}/{status.totalRequired}</span>
											</span>
										{:else}
											<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[9px] font-bold uppercase bg-surface-container-high text-slate-400 border border-slate-200 dark:border-slate-700">
												Belum Dinilai
											</span>
										{/if}
									</div>
								</div>

								<!-- Info Jabatan & Mini Visual Progress Bar -->
								<div class="mt-2.5 pt-2 border-t border-slate-100 dark:border-slate-800/60 space-y-1.5">
									<div class="flex items-center justify-between text-[10px]">
										<span class="font-semibold truncate max-w-[150px] text-on-surface-variant">
											{emp.positionTitle}
										</span>
										{#if status.isAssessed}
											<span class="font-mono font-bold text-primary">Avg: ★ {status.avgScore}</span>
										{:else}
											<span class="text-slate-400 font-mono">{status.totalRequired} Unit Standar</span>
										{/if}
									</div>

									<div class="space-y-0.5">
										<div class="flex items-center justify-between text-[9px] text-slate-400 font-mono">
											<span>Kelengkapan</span>
											<span class="font-bold {status.percent === 100 ? 'text-emerald-600 dark:text-emerald-400' : 'text-primary'}">
												{status.percent}% ({status.assessedCount}/{status.totalRequired} Unit)
											</span>
										</div>
										<div class="w-full h-1.5 rounded-full bg-surface-container-highest overflow-hidden">
											<div
												class="h-full rounded-full transition-all duration-300 {status.percent === 100 ? 'bg-emerald-500' : status.percent > 0 ? 'bg-primary' : 'bg-transparent'}"
												style="width: {status.percent}%"
											></div>
										</div>
									</div>
								</div>
							</button>
						{/each}

						{#if filteredSubordinates.length === 0}
							<div class="p-8 text-center text-xs text-slate-400 rounded-2xl bg-surface border border-dashed border-slate-200 dark:border-slate-800">
								<span class="material-symbols-outlined text-3xl text-slate-300 block mb-1">person_search</span>
								<p class="font-bold">Tidak ada bawahan yang cocok</p>
								<p class="text-[10px] mt-0.5">Ubah kata kunci pencarian atau filter status Anda.</p>
							</div>
						{/if}
					</div>
				</div>
			</div>

			<!-- ─── PANEL KANAN: FORM ASESMEN INDIVIDU KARYAWAN (col-span-8) ─── -->
			<div class="lg:col-span-8 space-y-4">
				{#if !selectedEmployee}
					<div class="p-12 text-center rounded-3xl bg-surface-container border border-slate-200/60 dark:border-slate-800/60 space-y-3">
						<span class="material-symbols-outlined text-5xl text-slate-400">touch_app</span>
						<h4 class="font-bold text-base text-on-surface">Pilih Karyawan Bawahan</h4>
						<p class="text-xs text-on-surface-variant max-w-sm mx-auto">
							Silakan pilih salah satu anggota tim bawahan langsung di panel kiri untuk membuka lembar kerja evaluasi kompetensi.
						</p>
					</div>
				{:else if selectedEmployeeCompetencies.length === 0}
					<div class="p-10 text-center rounded-3xl bg-surface-container border border-slate-200/60 dark:border-slate-800/60 space-y-3">
						<span class="material-symbols-outlined text-5xl text-amber-500">rule_settings</span>
						<h4 class="font-bold text-base text-on-surface">Standar Kompetensi Belum Ditetapkan</h4>
						<p class="text-xs text-on-surface-variant max-w-md mx-auto">
							Posisi <strong>"{selectedEmployee.positionTitle}"</strong> belum memiliki standar kompetensi wajib yang ditetapkan oleh tim HR.
						</p>
						<a
							href="/hris/lms"
							class="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-primary text-on-primary text-xs font-bold shadow-xs hover:opacity-90"
						>
							<span class="material-symbols-outlined text-sm">tune</span>
							<span>Tetapkan Standar di Modul LMS</span>
						</a>
					</div>
				{:else}
					<!-- Card Header Profil Karyawan Terpilih & Live Metrik -->
					<div class="p-5 rounded-3xl bg-surface-container border border-slate-200/60 dark:border-slate-800/60 space-y-4 shadow-sm">
						<div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
							<div class="flex items-center gap-3">
								<div class="w-12 h-12 rounded-2xl bg-gradient-to-tr from-primary to-indigo-600 text-on-primary font-black text-lg flex items-center justify-center shadow-sm">
									{selectedEmployee.name.charAt(0)}
								</div>
								<div>
									<div class="flex items-center gap-2">
										<h3 class="font-black text-base text-on-surface">{selectedEmployee.name}</h3>
										<span class="px-2 py-0.5 rounded-md font-mono text-[10px] font-bold bg-surface-container-high text-primary border border-slate-700">
											{selectedEmployee.payrollId}
										</span>
									</div>
									<p class="text-xs text-on-surface-variant font-medium mt-0.5">
										{selectedEmployee.positionTitle} • {selectedEmployee.department || currentAssessor?.department}
									</p>
								</div>
							</div>

							<!-- Action Buttons -->
							<div class="flex items-center gap-2 self-start sm:self-auto flex-wrap">
								<button
									type="button"
									onclick={() => openCreateTrainingRequestModal({
										title: `Pelatihan Kompetensi ${selectedEmployee.positionTitle}`,
										dept: selectedEmployee.department || currentAssessor?.department,
										justification: `Diusulkan berdasarkan evaluasi performa kerja dan pemenuhan standar kompetensi untuk ${selectedEmployee.name} (${selectedEmployee.payrollId}) pada posisi ${selectedEmployee.positionTitle}.`
									})}
									class="px-3 py-1.5 rounded-xl bg-primary/10 hover:bg-primary/20 text-primary border border-primary/30 text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5"
									title="Ajukan usulan pelatihan tim ke HRD berdasarkan karyawan ini"
								>
									<span class="material-symbols-outlined text-sm">post_add</span>
									<span>Usulkan Training</span>
								</button>

								<button
									type="button"
									onclick={resetRatingsForSelected}
									class="px-3 py-1.5 rounded-xl bg-surface-container-high hover:bg-surface-container-highest text-slate-400 hover:text-on-surface text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5"
									title="Reset semua pengisian lembar evaluasi karyawan ini"
								>
									<span class="material-symbols-outlined text-sm">restart_alt</span>
									<span>Reset Pengisian</span>
								</button>
							</div>
						</div>

						<!-- Realtime Calculation Metrics Bar (Netral & Objektif) -->
						<div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-3 border-t border-slate-200/40 dark:border-slate-800/40 text-xs">
							<div class="p-2.5 rounded-2xl bg-surface border border-slate-200/60 dark:border-slate-800/60">
								<p class="text-[10px] font-bold text-slate-400 uppercase">Total Kompetensi</p>
								<p class="text-base font-black text-on-surface mt-0.5 font-mono">{selectedEmployeeCompetencies.length} Unit</p>
							</div>
							<div class="p-2.5 rounded-2xl bg-surface border border-slate-200/60 dark:border-slate-800/60">
								<p class="text-[10px] font-bold text-slate-400 uppercase">Progres Penilaian</p>
								<p class="text-base font-black text-primary mt-0.5 font-mono">
									{selectedEmployeeAssessedCount} <span class="text-xs text-slate-400 font-normal">/ {selectedEmployeeCompetencies.length} Unit</span>
								</p>
							</div>
							<div class="p-2.5 rounded-2xl bg-surface border border-slate-200/60 dark:border-slate-800/60">
								<p class="text-[10px] font-bold text-slate-400 uppercase">Rata-rata Skor</p>
								<p class="text-base font-black text-on-surface mt-0.5 font-mono">
									{selectedEmployeeAvg} <span class="text-xs text-slate-400 font-normal">/ 5.0</span>
								</p>
							</div>
							<div class="p-2.5 rounded-2xl bg-surface border border-slate-200/60 dark:border-slate-800/60">
								<p class="text-[10px] font-bold text-slate-400 uppercase">Status Lembar Evaluasi</p>
								<p class="text-xs font-bold mt-1.5 flex items-center gap-1 {selectedEmployeeIsComplete ? 'text-primary' : 'text-amber-500'}">
									<span class="material-symbols-outlined text-sm">
										{selectedEmployeeIsComplete ? 'check_circle' : 'pending'}
									</span>
									<span>{selectedEmployeeIsComplete ? 'Siap Disimpan' : 'Belum Lengkap'}</span>
								</p>
							</div>
						</div>
					</div>

					<!-- Panduan Skala Kemahiran -->
					<div class="p-3 rounded-2xl bg-surface-container-low border border-slate-200/60 dark:border-slate-800/60 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs text-slate-400">
						<span class="font-bold text-on-surface flex items-center gap-1.5 text-[11px]">
							<span class="material-symbols-outlined text-sm text-primary">info</span>
							<span>Leveling: 1 (SOP Dasar) • 2 (Mandiri) • 3 (Problem Solving) • 4 (Supervisi) • 5 (Inovator/Ahli)</span>
						</span>
						<span class="text-[10px] font-semibold text-primary">Klik baris deskripsi level untuk langsung menilai</span>
					</div>

					<!-- Snippet Kartu Evaluasi Kompetensi Objektif (Blind Assessment: 5 Baris Teks Deskripsi Perilaku) -->
					{#snippet competencyCard(comp: any, aspectTitle: string, aspectColor: string)}
						{@const currentVal = getRating(selectedEmployee.payrollId, comp.competencyCode)}

						<div class="p-4 sm:p-5 rounded-3xl border bg-surface border-slate-200/80 dark:border-slate-800/80 shadow-xs space-y-3.5">
							<!-- Header Kompetensi: Kode, Nama, & Nilai Terpilih (Menampilkan Target Standar Jabatan) -->
							<div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200/50 dark:border-slate-800/50">
								<div class="space-y-1">
									<div class="flex items-center gap-2 flex-wrap">
										<span class="font-mono text-[11px] font-black px-2 py-0.5 rounded bg-surface-container-high text-primary border border-slate-700/40">
											{comp.competencyCode}
										</span>
										<span class="font-bold text-sm text-on-surface">{comp.competencyName}</span>
										{#if comp.requiredLevel}
											<span class="px-2 py-0.5 rounded-lg text-[10px] font-black uppercase tracking-wider bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 inline-flex items-center gap-1">
												<span class="material-symbols-outlined text-[11px]">flag</span>
												<span>Standar: Level {comp.requiredLevel}</span>
											</span>
										{/if}
									</div>
								</div>

								<!-- Status Nilai Terpilih -->
								<div class="flex items-center gap-2 flex-wrap">
									{#if currentVal > 0}
										<span class="px-2.5 py-1 rounded-xl text-[11px] font-bold bg-primary/10 text-primary border border-primary/20 flex items-center gap-1.5">
											<span class="material-symbols-outlined text-sm">check_circle</span>
											<span>Level {currentVal} Terpilih</span>
										</span>
									{:else}
										<span class="px-2.5 py-1 rounded-xl text-[11px] font-semibold bg-surface-container border border-slate-200 dark:border-slate-700 text-slate-400">
											Belum Dinilai
										</span>
									{/if}
								</div>
							</div>

							<!-- 5 Baris Leveling Interaktif (Klik Baris untuk Memilih Nilai Langsung) -->
							<div class="space-y-2">
								<div class="flex items-center justify-between">
									<span class="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
										Pilih Level Perilaku Karyawan:
									</span>
									<span class="text-[10px] text-slate-400 font-medium">Klik pada baris level untuk memberi nilai</span>
								</div>
								
								<div class="grid grid-cols-1 gap-1.5">
									{#each [1, 2, 3, 4, 5] as lvl}
										{@const reqLvl = Number(comp.requiredLevel || 0)}
										{@const isStandard = reqLvl === lvl}
										{@const isSelected = currentVal === lvl}
										{@const desc = getLevelDescription(comp.competencyCode, lvl)}

										<button
											type="button"
											onclick={() => setRating(selectedEmployee.payrollId, comp.competencyCode, lvl)}
											class="w-full text-left p-2.5 sm:p-3 rounded-2xl border transition-all cursor-pointer flex items-start gap-3 group
											{isSelected
												? 'bg-primary/10 border-primary ring-1 ring-primary/30 shadow-xs'
												: isStandard
												? 'bg-emerald-500/5 hover:bg-emerald-500/10 border-emerald-500/50 dark:border-emerald-500/30 shadow-2xs'
												: 'bg-surface-container-low hover:bg-surface-container-high border-slate-200/60 dark:border-slate-800/60'}"
										>
											<!-- Level Badge Number -->
											<div class="shrink-0 flex items-center justify-center w-7 h-7 rounded-xl font-mono text-xs font-black transition-all
												{isSelected
													? 'bg-primary text-on-primary shadow-xs scale-105'
													: isStandard
													? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/40 font-bold'
													: 'bg-surface-container-high text-slate-400 group-hover:text-on-surface'}">
												{lvl}
											</div>

											<!-- Konten Level -->
											<div class="flex-1 min-w-0">
												<div class="flex items-center gap-2 flex-wrap mb-0.5">
													<span class="font-bold text-xs {isSelected ? 'text-primary' : isStandard ? 'text-emerald-700 dark:text-emerald-300' : 'text-on-surface'}">
														Level {lvl}
													</span>
													{#if isStandard}
														<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
															<span class="material-symbols-outlined text-xs">flag</span>
															<span>Standar Jabatan (Target)</span>
														</span>
													{/if}
													{#if isSelected}
														<span class="ml-auto inline-flex items-center gap-1 text-[10px] font-bold text-primary">
															<span class="material-symbols-outlined text-xs">check_circle</span>
															<span>Level Terpilih</span>
														</span>
													{/if}
												</div>
												<p class="text-xs {isSelected ? 'text-on-surface font-medium' : isStandard ? 'text-slate-600 dark:text-slate-300 font-medium' : 'text-slate-400 group-hover:text-slate-300'} leading-relaxed">
													{desc}
												</p>
											</div>
										</button>
									{/each}
								</div>
							</div>

							<!-- Catatan Observasi Per Butir -->
							<div class="pt-1">
								<label class="block text-[10px] font-bold text-slate-400 uppercase mb-1">Catatan Observasi Khusus (Opsional):</label>
								<input
									type="text"
									placeholder="Tuliskan catatan observasi atau bukti perilaku nyata untuk kompetensi ini..."
									value={getNote(selectedEmployee.payrollId, comp.competencyCode)}
									oninput={(e) => setNote(selectedEmployee.payrollId, comp.competencyCode, (e.target as HTMLInputElement).value)}
									class="w-full px-3.5 py-2 rounded-xl bg-surface-container border border-slate-200/80 dark:border-slate-800 text-xs text-on-surface placeholder:text-slate-400 outline-none focus:border-primary transition-all"
								/>
							</div>
						</div>
					{/snippet}

					<!-- Form Penilaian Kompetensi Individu -->
					<div class="space-y-4">
						
						<!-- SEKSI 1: CORE COMPETENCY -->
						{#if coreCompetencies.length > 0}
							<div class="space-y-2.5">
								<div class="flex items-center gap-2">
									<span class="w-2.5 h-2.5 rounded-full bg-indigo-500"></span>
									<h4 class="font-black text-xs text-on-surface uppercase tracking-wider">
										Core Competency ({coreCompetencies.length} Unit)
									</h4>
								</div>

								<div class="space-y-3">
									{#each coreCompetencies as comp, idx (comp.id || `${comp.competencyCode}_${idx}`)}
										{@render competencyCard(comp, 'Core Competency', 'indigo')}
									{/each}
								</div>
							</div>
						{/if}

						<!-- SEKSI 2: BEHAVIORAL COMPETENCY -->
						{#if behavioralCompetencies.length > 0}
							<div class="space-y-2.5 pt-2">
								<div class="flex items-center gap-2">
									<span class="w-2.5 h-2.5 rounded-full bg-amber-500"></span>
									<h4 class="font-black text-xs text-on-surface uppercase tracking-wider">
										Behavioral Competency ({behavioralCompetencies.length} Unit)
									</h4>
								</div>

								<div class="space-y-3">
									{#each behavioralCompetencies as comp, idx (comp.id || `${comp.competencyCode}_${idx}`)}
										{@render competencyCard(comp, 'Behavioral Competency', 'amber')}
									{/each}
								</div>
							</div>
						{/if}

						<!-- SEKSI 3: TECHNICAL COMPETENCY -->
						{#if technicalCompetencies.length > 0}
							<div class="space-y-2.5 pt-2">
								<div class="flex items-center gap-2">
									<span class="w-2.5 h-2.5 rounded-full bg-emerald-500"></span>
									<h4 class="font-black text-xs text-on-surface uppercase tracking-wider">
										Technical Competency ({technicalCompetencies.length} Unit)
									</h4>
								</div>

								<div class="space-y-3">
									{#each technicalCompetencies as comp, idx (comp.id || `${comp.competencyCode}_${idx}`)}
										{@render competencyCard(comp, 'Technical Competency', 'emerald')}
									{/each}
								</div>
							</div>
						{/if}
					</div>

					<!-- Form Submit Lembar Penilaian Individu -->
					<div class="p-6 rounded-3xl bg-surface-container border border-slate-200/60 dark:border-slate-800/60 space-y-4">
						<div class="space-y-1.5">
							<label class="text-xs font-bold text-on-surface flex items-center gap-1.5">
								<span class="material-symbols-outlined text-sm text-primary">rate_review</span>
								<span>Catatan Observasi Evaluasi untuk {selectedEmployee.name}</span>
							</label>
							<textarea
								bind:value={generalNotes}
								rows={2}
								placeholder="Tuliskan catatan apresiasi, evaluasi perilaku, atau arahan kerja khusus bagi karyawan ini..."
								class="w-full p-3 rounded-2xl bg-surface border border-slate-200 dark:border-slate-800 text-xs text-on-surface outline-none"
							></textarea>
						</div>

						{#if notificationAlert}
							<div class="p-4 rounded-2xl flex items-start justify-between gap-3 text-xs transition-all {notificationAlert.type === 'success' ? 'bg-emerald-500/10 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400' : 'bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-400'}">
								<div class="flex items-start gap-2.5">
									<span class="material-symbols-outlined text-lg mt-0.5">
										{notificationAlert.type === 'success' ? 'check_circle' : 'error'}
									</span>
									<div>
										<h5 class="font-bold text-sm">{notificationAlert.title}</h5>
										<p class="mt-0.5 leading-relaxed">{notificationAlert.message}</p>
									</div>
								</div>
								<button 
									type="button" 
									onclick={() => (notificationAlert = null)}
									class="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
								>
									<span class="material-symbols-outlined text-base">close</span>
								</button>
							</div>
						{/if}

						<form
							method="POST"
							action="?/submitBatchAssessment"
							use:enhance={() => {
								isSubmitting = true;
								notificationAlert = null;
								return async ({ result, update }) => {
									isSubmitting = false;
									if (result.type === 'success') {
										const resData = result.data as any;
										if (resData?.success === false) {
											const msg = resData?.message || 'Gagal menyimpan hasil asesmen.';
											notifyError('Gagal Menyimpan', msg);
											notificationAlert = {
												type: 'error',
												title: 'Gagal Menyimpan',
												message: msg
											};
										} else {
											const msg = resData?.message || `Asesmen untuk ${selectedEmployee.name} berhasil disimpan!`;
											notifySuccess('Asesmen Tersimpan', msg);
											notificationAlert = {
												type: 'success',
												title: 'Asesmen Tersimpan',
												message: msg
											};
											await update();
										}
									} else if (result.type === 'failure') {
										const msg = (result.data as any)?.message || 'Formulir penilaian tidak valid.';
										notifyError('Gagal Menyimpan', msg);
										notificationAlert = {
											type: 'error',
											title: 'Gagal Menyimpan',
											message: msg
										};
									} else if (result.type === 'error') {
										const msg = (result.error as any)?.message || 'Terjadi kesalahan sistem server.';
										notifyError('Kesalahan Server', msg);
										notificationAlert = {
											type: 'error',
											title: 'Kesalahan Sistem',
											message: msg
										};
									}
								};
							}}
							class="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-2 border-t border-slate-200/40 dark:border-slate-800/40"
						>
							<input type="hidden" name="assessorName" value={currentAssessor?.name} />
							<input type="hidden" name="period" value={selectedPeriod} />
							<input type="hidden" name="positionTitle" value={selectedEmployee.positionTitle} />
							<input type="hidden" name="department" value={selectedEmployee.department || currentAssessor?.department} />
							<input type="hidden" name="notes" value={generalNotes} />
							<input
								type="hidden"
								name="evaluations"
								value={JSON.stringify(
									selectedEmployeeCompetencies.map((comp: any) => ({
										payrollId: selectedEmployee.payrollId,
										employeeName: selectedEmployee.name,
										positionTitle: selectedEmployee.positionTitle,
										department: selectedEmployee.department || currentAssessor?.department || 'General',
										competencyCode: comp.competencyCode,
										requiredLevel: comp.requiredLevel,
										actualLevel: getRating(selectedEmployee.payrollId, comp.competencyCode) || 3,
										notes: getNote(selectedEmployee.payrollId, comp.competencyCode)
									}))
								)}
							/>

							<div class="text-[11px] text-slate-400 font-medium">
								Penilaian objektif akan tersimpan ke basis data evaluasi kompetensi SDM PT BCS.
							</div>

							<button
								type="submit"
								disabled={isSubmitting || !selectedEmployeeIsComplete}
								class="px-6 py-2.5 rounded-xl bg-primary text-on-primary text-xs font-bold shadow-md hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed transition-all flex items-center justify-center gap-2 cursor-pointer self-stretch sm:self-auto"
							>
								{#if isSubmitting}
									<span class="material-symbols-outlined text-sm animate-spin">progress_activity</span>
									<span>Menyimpan Asesmen...</span>
								{:else if !selectedEmployeeIsComplete}
									<span class="material-symbols-outlined text-sm">edit_note</span>
									<span>Lengkapi Semua Nilai ({selectedEmployeeAssessedCount}/{selectedEmployeeCompetencies.length})</span>
								{:else}
									<span class="material-symbols-outlined text-sm">save</span>
									<span>Simpan Penilaian {selectedEmployee.name}</span>
								{/if}
							</button>
						</form>
					</div>
				{/if}
			</div>
		</div>

	{:else if activeViewTab === 'post_training_l3'}
		<!-- ═══════════════════════════════════════════════════════════════ -->
		<!-- TAB 2: PASCA-TRAINING 3 BULAN (LEVEL 3 KIRKPATRICK: BEHAVIOR)    -->
		<!-- ═══════════════════════════════════════════════════════════════ -->
		<div class="space-y-6">
			<!-- Banner Panduan Level 3 -->
			<div class="p-5 rounded-3xl bg-linear-to-r from-blue-500/10 via-indigo-500/5 to-transparent border border-blue-500/20 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
				<div class="flex items-start gap-3.5">
					<div class="w-10 h-10 rounded-2xl bg-blue-500/20 text-blue-500 flex items-center justify-center shrink-0">
						<span class="material-symbols-outlined text-xl">psychology</span>
					</div>
					<div>
						<div class="flex items-center gap-2">
							<h3 class="text-sm font-black text-on-surface">Evaluasi Perilaku Kerja 3 Bulan (Kirkpatrick Level 3: Behavior)</h3>
							<span class="px-2 py-0.5 rounded-full text-[10px] font-black bg-blue-500 text-white">Fase H+3 Bulan (Bersamaan L4 Post-Test)</span>
						</div>
						<p class="text-xs text-on-surface-variant mt-1 leading-relaxed max-w-3xl">
							Diisi oleh atasan langsung setelah masa observasi kerja 3 bulan pasca-pelatihan. Mengevaluasi perubahan riil dalam 3 aspek: <strong>Sikap & Perilaku</strong>, <strong>Pengetahuan</strong>, serta <strong>Keterampilan kerja</strong> di tempat tugas mengacu pada 15 butir skala 1–3.
						</p>
					</div>
				</div>
				<div class="flex items-center gap-3 shrink-0">
					<div class="text-right">
						<div class="text-xs text-on-surface-variant font-medium">Jatuh Tempo Hari Ini</div>
						<div class="text-lg font-black text-blue-500">{l3ReadyCount} Karyawan</div>
					</div>
				</div>
			</div>

			<!-- Bagian 1: Antrean Siap Dinilai (Jatuh Tempo >= 3 Bulan) -->
			<div class="space-y-3">
				<div class="flex items-center justify-between">
					<div class="flex items-center gap-2">
						<span class="material-symbols-outlined text-blue-500 text-base">notifications_active</span>
						<h4 class="text-xs font-black uppercase tracking-wider text-on-surface">Siap Dinilai (Masa Observasi 3 Bulan Terpenuhi)</h4>
						<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-500/15 text-blue-600 dark:text-blue-400">
							{l3ReadyEvals.length} Jatuh Tempo
						</span>
					</div>
				</div>

				{#if l3ReadyEvals.length === 0}
					<div class="p-8 rounded-3xl bg-surface-container border border-slate-200/60 dark:border-slate-800/60 text-center space-y-2">
						<span class="material-symbols-outlined text-4xl text-emerald-500">task_alt</span>
						<h5 class="text-sm font-black text-on-surface">Semua Karyawan Sudah Dievaluasi Level 3</h5>
						<p class="text-xs text-on-surface-variant max-w-md mx-auto">
							Tidak ada antrean evaluasi Level 3 (Behavior 3 Bulan) yang jatuh tempo saat ini.
						</p>
					</div>
				{:else}
					<div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
						{#each l3ReadyEvals as item}
							<div class="p-5 rounded-3xl bg-surface border-2 border-blue-500/30 dark:border-blue-500/20 shadow-xs flex flex-col justify-between space-y-4">
								<div class="space-y-3">
									<div class="flex items-start justify-between gap-2">
										<div class="flex items-center gap-3">
											<div class="w-10 h-10 rounded-2xl bg-blue-500/10 text-blue-600 font-black text-sm flex items-center justify-center shrink-0">
												{item.employeeName.charAt(0)}
											</div>
											<div>
												<h5 class="text-xs font-black text-on-surface line-clamp-1">{item.employeeName}</h5>
												<p class="text-[11px] text-on-surface-variant font-mono">{item.payrollId} • {item.positionTitle}</p>
											</div>
										</div>
										<span class="px-2 py-0.5 rounded-full text-[10px] font-black bg-rose-500/15 text-rose-600 dark:text-rose-400 whitespace-nowrap">
											Jatuh Tempo
										</span>
									</div>

									<div class="p-3 rounded-2xl bg-surface-container space-y-1.5 border border-slate-200/40 dark:border-slate-800/40">
										<div class="flex items-center justify-between text-[11px]">
											<span class="text-on-surface-variant font-medium">Training:</span>
											<span class="px-1.5 py-0.5 rounded-md text-[9px] font-bold bg-blue-500/10 text-blue-600">{item.courseCategory}</span>
										</div>
										<p class="text-xs font-bold text-on-surface line-clamp-2">{item.courseTitle}</p>
										<div class="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200/40 dark:border-slate-700/40 text-[10px]">
											<div>
												<span class="text-on-surface-variant block">Selesai Training:</span>
												<span class="font-mono font-bold text-on-surface">{item.trainingCompletedAt || '-'}</span>
											</div>
											<div>
												<span class="text-on-surface-variant block">Target Evaluasi:</span>
												<span class="font-mono font-black text-blue-600 dark:text-blue-400">{item.dueDate || '-'}</span>
											</div>
										</div>
									</div>
								</div>

								<button
									type="button"
									onclick={() => openL3Modal(item)}
									class="w-full py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-xs active:scale-98 transition-all cursor-pointer"
								>
									<span class="material-symbols-outlined text-sm">rate_review</span>
									<span>Beri Penilaian Behavior (15 Butir)</span>
								</button>
							</div>
						{/each}
					</div>
				{/if}
			</div>

			<!-- Bagian 2: Jadwal Mendatang (Masa Observasi Masih Berjalan) -->
			<div class="space-y-3 pt-4">
				<div class="flex items-center justify-between">
					<div class="flex items-center gap-2">
						<span class="material-symbols-outlined text-slate-400 text-base">hourglass_top</span>
						<h4 class="text-xs font-black uppercase tracking-wider text-on-surface">Jadwal Mendatang (Masa Observasi Berjalan)</h4>
						<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-500/15 text-slate-600 dark:text-slate-400">
							{l3UpcomingEvals.length} Berjalan
						</span>
					</div>
				</div>

				{#if l3UpcomingEvals.length > 0}
					<div class="rounded-3xl border border-slate-200/60 dark:border-slate-800/60 overflow-hidden shadow-xs bg-surface">
						<div class="overflow-x-auto">
							<table class="w-full text-xs text-left">
								<thead class="bg-surface-container-high border-b border-slate-200/60 dark:border-slate-800/60 font-bold text-on-surface">
									<tr>
										<th class="p-3">Karyawan</th>
										<th class="p-3">Pelatihan</th>
										<th class="p-3">Tgl Selesai Training</th>
										<th class="p-3">Jadwal Penilaian Level 3</th>
										<th class="p-3 text-center">Hitung Mundur</th>
										<th class="p-3 text-right">Status Form</th>
									</tr>
								</thead>
								<tbody class="divide-y divide-slate-200/60 dark:divide-slate-800/60">
									{#each l3UpcomingEvals as item}
										<tr class="hover:bg-surface-container/50">
											<td class="p-3">
												<div class="font-bold text-on-surface">{item.employeeName}</div>
												<div class="text-[10px] font-mono text-on-surface-variant">{item.payrollId} • {item.positionTitle}</div>
											</td>
											<td class="p-3">
												<div class="font-bold text-on-surface">{item.courseTitle}</div>
												<div class="text-[10px] text-on-surface-variant">{item.courseCategory}</div>
											</td>
											<td class="p-3 font-mono text-on-surface-variant">
												{item.trainingCompletedAt || '-'}
											</td>
											<td class="p-3 font-mono font-bold text-on-surface">
												{item.dueDate || '-'}
											</td>
											<td class="p-3 text-center">
												<span class="px-2.5 py-1 rounded-xl text-xs font-black bg-blue-500/10 text-blue-500">
													{getDaysRemaining(item.dueDate)} hari lagi
												</span>
											</td>
											<td class="p-3 text-right">
												<span class="px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-500/10 text-slate-400">
													Observasi Berjalan
												</span>
											</td>
										</tr>
									{/each}
								</tbody>
							</table>
						</div>
					</div>
				{/if}
			</div>

			<!-- Bagian 3: Riwayat Evaluasi Selesai (Level 3) -->
			<div class="space-y-3 pt-4">
				<div class="flex items-center justify-between">
					<div class="flex items-center gap-2">
						<span class="material-symbols-outlined text-emerald-500 text-base">check_circle</span>
						<h4 class="text-xs font-black uppercase tracking-wider text-on-surface">Riwayat Penilaian Selesai (Level 3 Behavior)</h4>
						<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
							{l3CompletedEvals.length} Selesai
						</span>
					</div>
				</div>

				{#if l3CompletedEvals.length > 0}
					<div class="rounded-3xl border border-slate-200/60 dark:border-slate-800/60 overflow-hidden shadow-xs bg-surface">
						<div class="overflow-x-auto">
							<table class="w-full text-xs text-left">
								<thead class="bg-surface-container-high border-b border-slate-200/60 dark:border-slate-800/60 font-bold text-on-surface">
									<tr>
										<th class="p-3">Karyawan</th>
										<th class="p-3">Pelatihan</th>
										<th class="p-3 text-center">Rata-rata Skor</th>
										<th class="p-3">Saran & Masukan Atasan</th>
										<th class="p-3">Tgl Review</th>
										<th class="p-3 text-right">Aksi</th>
									</tr>
								</thead>
								<tbody class="divide-y divide-slate-200/60 dark:divide-slate-800/60">
									{#each l3CompletedEvals as item}
										<tr class="hover:bg-surface-container/50">
											<td class="p-3">
												<div class="font-bold text-on-surface">{item.employeeName}</div>
												<div class="text-[10px] font-mono text-on-surface-variant">{item.payrollId} • {item.positionTitle}</div>
											</td>
											<td class="p-3">
												<div class="font-bold text-on-surface">{item.courseTitle}</div>
												<div class="text-[10px] text-on-surface-variant">{item.courseCategory}</div>
											</td>
											<td class="p-3 text-center">
												<span class="px-2.5 py-1 rounded-xl text-xs font-black bg-blue-500/10 text-blue-600 dark:text-blue-400 font-mono">
													{item.l3AvgScore ? `${item.l3AvgScore} / 3.0` : `${item.l3BehaviorScore || 3} / 3.0`}
												</span>
											</td>
											<td class="p-3 text-on-surface-variant max-w-sm truncate text-xs">
												{item.l3Feedback || item.l3Notes || '-'}
											</td>
											<td class="p-3 text-on-surface-variant font-mono text-[11px]">
												{item.l3ReviewedAt || '-'}
											</td>
											<td class="p-3 text-right">
												<button
													type="button"
													onclick={() => openL3Modal(item)}
													class="px-2.5 py-1 rounded-lg bg-surface-container border border-slate-200 dark:border-slate-700 text-xs font-bold hover:bg-surface-container-high cursor-pointer"
												>
													Edit
												</button>
											</td>
										</tr>
									{/each}
								</tbody>
							</table>
						</div>
					</div>
				{/if}
			</div>
		</div>

	{:else if activeViewTab === 'post_training_l4_pre'}
		<!-- ═══════════════════════════════════════════════════════════════ -->
		<!-- TAB 3: LEVEL 4 PRE-TEST (BASELINE 3 BULAN SEBELUM TRAINING)      -->
		<!-- ═══════════════════════════════════════════════════════════════ -->
		<div class="space-y-6">
			<!-- Banner Panduan Level 4 Pre-Test -->
			<div class="p-5 rounded-3xl bg-linear-to-r from-indigo-500/10 via-blue-500/5 to-transparent border border-indigo-500/20 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
				<div class="flex items-start gap-3.5">
					<div class="w-10 h-10 rounded-2xl bg-indigo-500/20 text-indigo-500 flex items-center justify-center shrink-0">
						<span class="material-symbols-outlined text-xl">history_edu</span>
					</div>
					<div>
						<div class="flex items-center gap-2">
							<h3 class="text-sm font-black text-on-surface">Evaluasi Baseline Kondisi 3 Bulan Sebelum Training (Level 4 Pre-Test)</h3>
							<span class="px-2 py-0.5 rounded-full text-[10px] font-black bg-indigo-500 text-white">Masa Pengisian: 10 Hari</span>
						</div>
						<p class="text-xs text-on-surface-variant mt-1 leading-relaxed max-w-3xl">
							Diisi oleh atasan langsung segera setelah karyawan menyelesaikan pelatihan (berbarengan pengisian Level 1). Berfungsi sebagai <strong>data dasar (baseline)</strong> performa karyawan dalam 3 bulan <em>sebelum</em> training untuk dikomparasikan dengan dampak nyata pada Level 4 Post-Test (setelah 3 bulan kerja di lapangan).
						</p>
					</div>
				</div>
				<div class="flex items-center gap-3 shrink-0">
					<div class="text-right">
						<div class="text-xs text-on-surface-variant font-medium">Antrean Menunggu</div>
						<div class="text-lg font-black text-indigo-500">{l4PrePendingCount} Karyawan</div>
					</div>
				</div>
			</div>

			<!-- Bagian 1: Antrean Pengisian Pre-Test (SLA 10 Hari) -->
			<div class="space-y-3">
				<div class="flex items-center justify-between">
					<div class="flex items-center gap-2">
						<span class="material-symbols-outlined text-indigo-500 text-base">pending_actions</span>
						<h4 class="text-xs font-black uppercase tracking-wider text-on-surface">Antrean Pengisian Baseline (Tenggat 10 Hari)</h4>
						<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-500/15 text-indigo-600 dark:text-indigo-400">
							{l4PrePendingEvals.length} Perlu Dinilai
						</span>
					</div>
				</div>

				{#if l4PrePendingEvals.length === 0}
					<div class="p-8 rounded-3xl bg-surface-container border border-slate-200/60 dark:border-slate-800/60 text-center space-y-2">
						<span class="material-symbols-outlined text-4xl text-emerald-500">task_alt</span>
						<h5 class="text-sm font-black text-on-surface">Semua Evaluasi Pre-Test Selesai</h5>
						<p class="text-xs text-on-surface-variant max-w-md mx-auto">
							Tidak ada antrean Level 4 Pre-Test yang tertunda. Seluruh data baseline kondisi 3 bulan sebelum training telah terisi lengkap.
						</p>
					</div>
				{:else}
					<div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
						{#each l4PrePendingEvals as item}
							{@const remaining = getPreRemainingDays(item.l4PreDueDate)}
							<div class="p-5 rounded-3xl bg-surface border-2 {remaining.isOverdue ? 'border-rose-500/40 dark:border-rose-500/30' : 'border-indigo-500/30 dark:border-indigo-500/20'} shadow-xs flex flex-col justify-between space-y-4">
								<div class="space-y-3">
									<div class="flex items-start justify-between gap-2">
										<div class="flex items-center gap-3">
											<div class="w-10 h-10 rounded-2xl {remaining.isOverdue ? 'bg-rose-500/10 text-rose-600' : 'bg-indigo-500/10 text-indigo-600'} font-black text-sm flex items-center justify-center shrink-0">
												{item.employeeName.charAt(0)}
											</div>
											<div>
												<h5 class="text-xs font-black text-on-surface line-clamp-1">{item.employeeName}</h5>
												<p class="text-[11px] text-on-surface-variant font-mono">{item.payrollId} • {item.positionTitle}</p>
											</div>
										</div>
										{#if remaining.isOverdue}
											<span class="px-2 py-0.5 rounded-full text-[10px] font-black bg-rose-500/15 text-rose-600 dark:text-rose-400 whitespace-nowrap animate-pulse">
												Overdue ({remaining.days} hr)
											</span>
										{:else}
											<span class="px-2 py-0.5 rounded-full text-[10px] font-black bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 whitespace-nowrap">
												Sisa {remaining.days} hr
											</span>
										{/if}
									</div>

									<div class="p-3 rounded-2xl bg-surface-container space-y-1.5 border border-slate-200/40 dark:border-slate-800/40">
										<div class="flex items-center justify-between text-[11px]">
											<span class="text-on-surface-variant font-medium">Training:</span>
											<span class="px-1.5 py-0.5 rounded-md text-[9px] font-bold bg-indigo-500/10 text-indigo-600">{item.courseCategory}</span>
										</div>
										<p class="text-xs font-bold text-on-surface line-clamp-2">{item.courseTitle}</p>
										<div class="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200/40 dark:border-slate-700/40 text-[10px]">
											<div>
												<span class="text-on-surface-variant block">Selesai Training:</span>
												<span class="font-mono font-bold text-on-surface">{item.trainingCompletedAt || '-'}</span>
											</div>
											<div>
												<span class="text-on-surface-variant block">Batas Waktu (SLA):</span>
												<span class="font-mono font-black {remaining.isOverdue ? 'text-rose-600' : 'text-indigo-600'}">{item.l4PreDueDate || '-'}</span>
											</div>
										</div>
									</div>
								</div>

								<button
									type="button"
									onclick={() => openL4PreModal(item)}
									class="w-full py-2.5 px-4 rounded-xl {remaining.isOverdue ? 'bg-rose-600 hover:bg-rose-700' : 'bg-indigo-600 hover:bg-indigo-700'} text-white font-bold text-xs flex items-center justify-center gap-2 shadow-xs active:scale-98 transition-all cursor-pointer"
								>
									<span class="material-symbols-outlined text-sm">edit_note</span>
									<span>Isi Evaluasi Pre-Test (Baseline)</span>
								</button>
							</div>
						{/each}
					</div>
				{/if}
			</div>

			<!-- Bagian 2: Riwayat Evaluasi Selesai (Level 4 Pre-Test) -->
			<div class="space-y-3 pt-4">
				<div class="flex items-center justify-between">
					<div class="flex items-center gap-2">
						<span class="material-symbols-outlined text-emerald-500 text-base">verified</span>
						<h4 class="text-xs font-black uppercase tracking-wider text-on-surface">Riwayat Baseline Selesai (Level 4 Pre-Test)</h4>
						<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
							{l4PreCompletedEvals.length} Selesai
						</span>
					</div>
				</div>

				{#if l4PreCompletedEvals.length > 0}
					<div class="rounded-3xl border border-slate-200/60 dark:border-slate-800/60 overflow-hidden shadow-xs bg-surface">
						<div class="overflow-x-auto">
							<table class="w-full text-xs text-left">
								<thead class="bg-surface-container-high border-b border-slate-200/60 dark:border-slate-800/60 font-bold text-on-surface">
									<tr>
										<th class="p-3">Karyawan</th>
										<th class="p-3">Pelatihan</th>
										<th class="p-3">Kategori Skill</th>
										<th class="p-3">Metrik Baseline (3 Bln Pra-Training)</th>
										<th class="p-3">Tgl Review</th>
										<th class="p-3">Catatan</th>
										<th class="p-3 text-right">Aksi</th>
									</tr>
								</thead>
								<tbody class="divide-y divide-slate-200/60 dark:divide-slate-800/60">
									{#each l4PreCompletedEvals as item}
										{@const catConfig = preSkillCategoryDefinitions[item.l4PreSkillCategory as keyof typeof preSkillCategoryDefinitions] || preSkillCategoryDefinitions['Technical Skill']}
										<tr class="hover:bg-surface-container/50">
											<td class="p-3">
												<div class="font-bold text-on-surface">{item.employeeName}</div>
												<div class="text-[10px] font-mono text-on-surface-variant">{item.payrollId} • {item.positionTitle}</div>
											</td>
											<td class="p-3">
												<div class="font-bold text-on-surface">{item.courseTitle}</div>
												<div class="text-[10px] text-on-surface-variant">{item.courseCategory}</div>
											</td>
											<td class="p-3">
												<span class="px-2 py-0.5 rounded-lg text-xs font-bold border {catConfig.badgeColor}">
													{item.l4PreSkillCategory || 'Technical Skill'}
												</span>
											</td>
											<td class="p-3">
												<div class="grid grid-cols-2 gap-1.5 text-[11px]">
													{#each catConfig.metrics as m, mIdx}
														{@const val = item.l4PreMetrics?.[m.id]}
														{@const opt = getL4Option(m.ruleType || m.direction || 'decrease', val)}
														<div class="flex items-center gap-1 font-mono">
															<span class="text-slate-400 font-bold">P{mIdx + 1}:</span>
															{#if opt}
																<span class="px-1.5 py-0.5 rounded text-[10px] font-bold border {opt.badgeClass}">
																	★ {opt.score} ({opt.category})
																</span>
															{:else}
																<strong class="text-on-surface">{val !== undefined && val !== '' ? val : '-'}</strong>
															{/if}
														</div>
													{/each}
												</div>
											</td>
											<td class="p-3 text-on-surface-variant font-mono text-[11px]">
												{item.l4PreReviewedAt || '-'}
											</td>
											<td class="p-3 text-on-surface-variant max-w-xs truncate">
												{item.l4PreNotes || '-'}
											</td>
											<td class="p-3 text-right">
												<button
													type="button"
													onclick={() => openL4PreModal(item)}
													class="px-2.5 py-1 rounded-lg bg-surface-container border border-slate-200 dark:border-slate-700 text-xs font-bold hover:bg-surface-container-high cursor-pointer"
												>
													Edit
												</button>
											</td>
										</tr>
									{/each}
								</tbody>
							</table>
						</div>
					</div>
				{/if}
			</div>
		</div>

	{:else if activeViewTab === 'post_training_l4_post'}
		<!-- ═══════════════════════════════════════════════════════════════ -->
		<!-- TAB 4: PASCA-TRAINING 3 BULAN (LEVEL 4 KIRKPATRICK: POST-TEST)   -->
		<!-- ═══════════════════════════════════════════════════════════════ -->
		<div class="space-y-6">
			<!-- Banner Panduan Level 4 -->
			<div class="p-5 rounded-3xl bg-linear-to-r from-amber-500/10 via-orange-500/5 to-transparent border border-amber-500/20 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
				<div class="flex items-start gap-3.5">
					<div class="w-10 h-10 rounded-2xl bg-amber-500/20 text-amber-500 flex items-center justify-center shrink-0">
						<span class="material-symbols-outlined text-xl">trending_up</span>
					</div>
					<div>
						<div class="flex items-center gap-2">
							<h3 class="text-sm font-black text-on-surface">Evaluasi Dampak Bisnis 3 Bulan (Kirkpatrick Level 4: Business Results)</h3>
							<span class="px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-500 text-white">Fase 2 Pasca-Training (H+90 Hari)</span>
						</div>
						<p class="text-xs text-on-surface-variant mt-1 leading-relaxed max-w-3xl">
							Diisi oleh atasan langsung setelah masa observasi kerja 3 bulan pasca-training. Tujuannya membuktikan dampak nyata terhadap efisiensi unit kerja, produktivitas harian, serta penurunan angka komplain/insiden kerja.
						</p>
					</div>
				</div>
				<div class="flex items-center gap-3 shrink-0">
					<div class="text-right">
						<div class="text-xs text-on-surface-variant font-medium">Jatuh Tempo Hari Ini</div>
						<div class="text-lg font-black text-amber-500">{l4ReadyCount} Karyawan</div>
					</div>
				</div>
			</div>

			<!-- Bagian 1: Antrean Siap Dinilai (Jatuh Tempo >= 3 Bulan) -->
			<div class="space-y-3">
				<div class="flex items-center justify-between">
					<div class="flex items-center gap-2">
						<span class="material-symbols-outlined text-amber-500 text-base">notifications_active</span>
						<h4 class="text-xs font-black uppercase tracking-wider text-on-surface">Siap Dinilai (Masa Observasi 3 Bulan Terpenuhi)</h4>
						<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-600 dark:text-amber-400">
							{l4ReadyEvals.length} Jatuh Tempo
						</span>
					</div>
				</div>

				{#if l4ReadyEvals.length === 0}
					<div class="p-8 rounded-3xl bg-surface-container border border-slate-200/60 dark:border-slate-800/60 text-center space-y-2">
						<span class="material-symbols-outlined text-4xl text-emerald-500">verified</span>
						<h5 class="text-sm font-black text-on-surface">Tidak Ada Evaluasi Jatuh Tempo</h5>
						<p class="text-xs text-on-surface-variant max-w-md mx-auto">
							Semua evaluasi Level 4 yang jatuh tempo sudah Anda lengkapi. Periksa daftar jadwal mendatang di bawah untuk pelatihan yang sedang berjalan.
						</p>
					</div>
				{:else}
					<div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
						{#each l4ReadyEvals as item}
							<div class="p-5 rounded-3xl bg-surface border-2 border-amber-500/30 dark:border-amber-500/20 shadow-xs flex flex-col justify-between space-y-4">
								<div class="space-y-3">
									<div class="flex items-start justify-between gap-2">
										<div class="flex items-center gap-3">
											<div class="w-10 h-10 rounded-2xl bg-amber-500/10 text-amber-600 font-black text-sm flex items-center justify-center shrink-0">
												{item.employeeName.charAt(0)}
											</div>
											<div>
												<h5 class="text-xs font-black text-on-surface line-clamp-1">{item.employeeName}</h5>
												<p class="text-[11px] text-on-surface-variant font-mono">{item.payrollId} • {item.positionTitle}</p>
											</div>
										</div>
										<span class="px-2 py-0.5 rounded-full text-[10px] font-black bg-rose-500/15 text-rose-600 dark:text-rose-400 whitespace-nowrap">
											Jatuh Tempo
										</span>
									</div>

									<div class="p-3 rounded-2xl bg-surface-container space-y-1.5 border border-slate-200/40 dark:border-slate-800/40">
										<div class="flex items-center justify-between text-[11px]">
											<span class="text-on-surface-variant font-medium">Training:</span>
											<span class="px-1.5 py-0.5 rounded-md text-[9px] font-bold bg-amber-500/10 text-amber-600">{item.courseCategory}</span>
										</div>
										<p class="text-xs font-bold text-on-surface line-clamp-2">{item.courseTitle}</p>
										<div class="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200/40 dark:border-slate-700/40 text-[10px]">
											<div>
												<span class="text-on-surface-variant block">Selesai Training:</span>
												<span class="font-mono font-bold text-on-surface">{item.trainingCompletedAt || '-'}</span>
											</div>
											<div>
												<span class="text-on-surface-variant block">Target Evaluasi:</span>
												<span class="font-mono font-black text-amber-600 dark:text-amber-400">{item.dueDate || '-'}</span>
											</div>
										</div>
									</div>
								</div>

								<button
									type="button"
									onclick={() => openL4Modal(item)}
									class="w-full py-2.5 px-4 rounded-xl bg-amber-500 hover:bg-amber-600 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-xs active:scale-98 transition-all cursor-pointer"
								>
									<span class="material-symbols-outlined text-sm">checklist</span>
									<span>Evaluasi Hasil 3 Bulan</span>
								</button>
							</div>
						{/each}
					</div>
				{/if}
			</div>

			<!-- Bagian 2: Jadwal Mendatang (Masa Observasi Masih Berjalan) -->
			<div class="space-y-3 pt-4">
				<div class="flex items-center justify-between">
					<div class="flex items-center gap-2">
						<span class="material-symbols-outlined text-slate-400 text-base">hourglass_top</span>
						<h4 class="text-xs font-black uppercase tracking-wider text-on-surface">Jadwal Mendatang (Masa Observasi 3 Bulan Berjalan)</h4>
						<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-500/15 text-slate-600 dark:text-slate-400">
							{l4UpcomingEvals.length} Berjalan
						</span>
					</div>
				</div>

				{#if l4UpcomingEvals.length > 0}
					<div class="rounded-3xl border border-slate-200/60 dark:border-slate-800/60 overflow-hidden shadow-xs bg-surface">
						<div class="overflow-x-auto">
							<table class="w-full text-xs text-left">
								<thead class="bg-surface-container-high border-b border-slate-200/60 dark:border-slate-800/60 font-bold text-on-surface">
									<tr>
										<th class="p-3">Karyawan</th>
										<th class="p-3">Pelatihan</th>
										<th class="p-3">Tgl Selesai Training</th>
										<th class="p-3">Jadwal Penilaian Level 4</th>
										<th class="p-3 text-center">Hitung Mundur</th>
										<th class="p-3 text-right">Status Form</th>
									</tr>
								</thead>
								<tbody class="divide-y divide-slate-200/60 dark:divide-slate-800/60">
									{#each l4UpcomingEvals as item}
										<tr class="hover:bg-surface-container/50">
											<td class="p-3">
												<div class="font-bold text-on-surface">{item.employeeName}</div>
												<div class="text-[10px] font-mono text-on-surface-variant">{item.payrollId} • {item.positionTitle}</div>
											</td>
											<td class="p-3">
												<div class="font-bold text-on-surface">{item.courseTitle}</div>
												<div class="text-[10px] text-on-surface-variant">{item.courseCategory}</div>
											</td>
											<td class="p-3 font-mono text-on-surface-variant">
												{item.trainingCompletedAt || '-'}
											</td>
											<td class="p-3 font-mono font-bold text-on-surface">
												{item.dueDate || '-'}
											</td>
											<td class="p-3 text-center">
												<span class="px-2.5 py-1 rounded-xl text-xs font-black bg-blue-500/10 text-blue-500">
													{getDaysRemaining(item.dueDate)} hari lagi
												</span>
											</td>
											<td class="p-3 text-right">
												<span class="px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-500/10 text-slate-400">
													Observasi Berjalan
												</span>
											</td>
										</tr>
									{/each}
								</tbody>
							</table>
						</div>
					</div>
				{/if}
			</div>

			<!-- Bagian 3: Riwayat Penilaian Selesai Level 4 -->
			<div class="space-y-3 pt-4">
				<div class="flex items-center justify-between">
					<div class="flex items-center gap-2">
						<span class="material-symbols-outlined text-emerald-500 text-base">verified</span>
						<h4 class="text-xs font-black uppercase tracking-wider text-on-surface">Riwayat Penilaian Selesai (Level 4)</h4>
						<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
							{l4CompletedEvals.length} Selesai
						</span>
					</div>
				</div>

				{#if l4CompletedEvals.length > 0}
					<div class="rounded-3xl border border-slate-200/60 dark:border-slate-800/60 overflow-hidden shadow-xs bg-surface">
						<div class="overflow-x-auto">
							<table class="w-full text-xs text-left">
								<thead class="bg-surface-container-high border-b border-slate-200/60 dark:border-slate-800/60 font-bold text-on-surface">
									<tr>
										<th class="p-3">Karyawan</th>
										<th class="p-3">Pelatihan</th>
										<th class="p-3">Kategori Skill</th>
										<th class="p-3">Komparasi Hasil (Sebelum ➔ Sesudah)</th>
										<th class="p-3">Rekomendasi / Catatan</th>
										<th class="p-3">Tgl Review</th>
										<th class="p-3 text-right">Aksi</th>
									</tr>
								</thead>
								<tbody class="divide-y divide-slate-200/60 dark:divide-slate-800/60">
									{#each l4CompletedEvals as item}
										{@const catKey = item.l4PreSkillCategory || 'Technical Skill'}
										{@const catConfig = preSkillCategoryDefinitions[catKey as keyof typeof preSkillCategoryDefinitions] || preSkillCategoryDefinitions['Technical Skill']}
										<tr class="hover:bg-surface-container/50">
											<td class="p-3">
												<div class="font-bold text-on-surface">{item.employeeName}</div>
												<div class="text-[10px] font-mono text-on-surface-variant">{item.payrollId} • {item.positionTitle}</div>
											</td>
											<td class="p-3">
												<div class="font-bold text-on-surface">{item.courseTitle}</div>
												<div class="text-[10px] text-on-surface-variant">{item.courseCategory}</div>
											</td>
											<td class="p-3">
												<span class="px-2 py-0.5 rounded-lg text-xs font-bold border {catConfig.badgeColor}">
													{catConfig.label}
												</span>
											</td>
											<td class="p-3">
												<div class="grid grid-cols-2 gap-1.5 text-[11px]">
													{#each catConfig.metrics as m}
														{@const dir = m.direction || 'decrease'}
														{@const rule = m.ruleType || dir}
														{@const pre = item.l4PreMetrics?.[m.id]}
														{@const post = item.l4PostMetrics?.[m.id]}
														{@const preOpt = getL4Option(rule, pre)}
														{@const postOpt = getL4Option(rule, post)}
														<div class="flex items-center gap-1 font-mono">
															<span class="text-slate-400 font-bold">{m.id.toUpperCase()}:</span>
															<span class="text-slate-400">{preOpt ? `★${preOpt.score}` : (pre !== undefined && pre !== '' ? pre : '-')}</span>
															<span class="text-slate-400 text-[10px]">➔</span>
															<strong class="{postOpt ? (postOpt.score >= (preOpt?.score || 0) ? 'text-emerald-500' : 'text-rose-500') : 'text-on-surface'}">
																{postOpt ? `★${postOpt.score} (${postOpt.category})` : (post !== undefined && post !== '' ? post : '-')}
															</strong>
														</div>
													{/each}
												</div>
											</td>
											<td class="p-3 text-on-surface-variant max-w-xs truncate text-xs">
												{item.l4PostNotes || item.l4Notes || '-'}
											</td>
											<td class="p-3 text-on-surface-variant font-mono text-[11px]">
												{item.l4PostReviewedAt || item.l4ReviewedAt || '-'}
											</td>
											<td class="p-3 text-right">
												<button
													type="button"
													onclick={() => openL4Modal(item)}
													class="px-2.5 py-1 rounded-lg bg-surface-container border border-slate-200 dark:border-slate-700 text-xs font-bold hover:bg-surface-container-high cursor-pointer"
												>
													Edit
												</button>
											</td>
										</tr>
									{/each}
								</tbody>
							</table>
						</div>
					</div>
				{/if}
			</div>
		</div>

	{:else if activeViewTab === 'history'}
		<!-- ═══════════════════════════════════════════════════════════════ -->
		<!-- TAB RIWAYAT ASESMEN (HISTORY VIEW)                              -->
		<!-- ═══════════════════════════════════════════════════════════════ -->
		<div class="space-y-4">
			<!-- Toolbar Pencarian & Filter Riwayat -->
			<div class="p-4 rounded-3xl bg-surface-container border border-slate-200/60 dark:border-slate-800/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
				<div class="relative flex-1 max-w-md">
					<span class="material-symbols-outlined absolute left-3 top-2 text-slate-400 text-sm">search</span>
					<input
						type="text"
						bind:value={historySearchQuery}
						placeholder="Cari nama karyawan, NIK, jabatan, atau kode kompetensi..."
						class="w-full pl-8 pr-3 py-1.5 rounded-xl bg-surface border border-slate-200 dark:border-slate-700 text-xs text-on-surface outline-none"
					/>
				</div>

				<div class="flex items-center gap-2">
					<span class="text-slate-400 font-bold">Periode:</span>
					<select
						bind:value={historyPeriodFilter}
						class="px-3 py-1.5 rounded-xl bg-surface border border-slate-200 dark:border-slate-700 text-xs text-on-surface font-semibold"
					>
						<option value="All">Semua Periode</option>
						{#each assessmentPeriods as prd}
							<option value={prd}>{prd}</option>
						{/each}
					</select>

					<button
						type="button"
						onclick={exportAssessmentHistoryCSV}
						class="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold flex items-center gap-1.5 transition-all cursor-pointer shadow-xs text-xs"
						title="Download Riwayat Evaluasi Kompetensi (Format Excel/CSV)"
					>
						<span class="material-symbols-outlined text-sm">download</span>
						<span>Export Excel</span>
					</button>
				</div>
			</div>

			<!-- Tabel Riwayat -->
			<div class="rounded-3xl border border-slate-200/60 dark:border-slate-800/60 overflow-hidden shadow-xl bg-surface">
				<div class="overflow-x-auto">
					<table class="w-full text-xs text-left">
						<thead class="bg-surface-container-high border-b border-slate-200/60 dark:border-slate-800/60 font-bold text-on-surface">
							<tr>
								<th class="p-3">Periode</th>
								<th class="p-3">Nama Karyawan</th>
								<th class="p-3">Posisi Jabatan</th>
								<th class="p-3">Kompetensi</th>
								<th class="p-3 text-center">Nilai Diberikan</th>
								<th class="p-3">Catatan Observasi</th>
								<th class="p-3">Asesor</th>
								<th class="p-3">Tanggal</th>
							</tr>
						</thead>
						<tbody class="divide-y divide-slate-200/60 dark:divide-slate-800/60">
							{#each filteredHistory as a}
								<tr class="hover:bg-surface-container/40">
									<td class="p-3 font-mono font-bold text-primary">{a.period}</td>
									<td class="p-3">
										<p class="font-bold text-on-surface">{a.employeeName}</p>
										<p class="font-mono text-[10px] text-slate-400">{a.payrollId}</p>
									</td>
									<td class="p-3 text-slate-400">{a.positionTitle}</td>
									<td class="p-3 font-medium">
										<span class="font-mono text-[10px] font-bold text-primary mr-1">[{a.competencyCode}]</span>
										<span>{a.competencyName}</span>
									</td>
									<td class="p-3 text-center">
										<span class="inline-flex items-center px-2.5 py-1 rounded-xl font-mono text-xs font-black bg-primary/10 text-primary border border-primary/20">
											Level {a.actualLevel}
										</span>
									</td>
									<td class="p-3 text-slate-500 max-w-[200px] truncate" title={a.notes}>
										{a.notes || '-'}
									</td>
									<td class="p-3 text-slate-400">{a.assessorName}</td>
									<td class="p-3 text-slate-500 font-mono text-[10px]">{a.assessmentDate}</td>
								</tr>
							{/each}

							{#if filteredHistory.length === 0}
								<tr>
									<td colspan="8" class="p-8 text-center text-slate-400">
										<span class="material-symbols-outlined text-4xl block mb-2 text-slate-300">search_off</span>
										<p class="font-bold">Tidak ada riwayat asesmen yang cocok dengan filter pencarian.</p>
									</td>
								</tr>
							{/if}
						</tbody>
					</table>
				</div>
			</div>
		</div>
	{:else if activeViewTab === 'training_requests'}
		<!-- ═══════════════════════════════════════════════════════════════ -->
		<!-- TAB USULAN & REQUEST PELATIHAN TIM (SUPERVISOR TO HRD)         -->
		<!-- ═══════════════════════════════════════════════════════════════ -->
		<div class="space-y-5">
			<!-- Header Banner & Action Button -->
			<div class="p-5 rounded-3xl bg-surface border border-slate-200/80 dark:border-slate-800/80 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
				<div>
					<div class="flex items-center gap-2">
						<span class="px-2.5 py-1 rounded-xl text-xs font-black bg-primary/10 text-primary border border-primary/20">
							Supervisor Request
						</span>
						<span class="px-2.5 py-1 rounded-xl text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
							{currentAssessor?.department || 'Operations'}
						</span>
					</div>
					<h3 class="text-base font-black text-on-surface mt-2 tracking-tight">Usulan & Kebutuhan Pelatihan Tim ke HRD</h3>
					<p class="text-xs text-on-surface-variant mt-0.5 leading-relaxed max-w-2xl">
						Ajukan rekomendasi pelatihan tim bawahan langsung berdasarkan evaluasi performa kerja dan kebutuhan operasional. Permintaan akan diverifikasi oleh HRD (Pending, Approved, atau Hold).
					</p>
				</div>
				<button
					type="button"
					onclick={() => openCreateTrainingRequestModal()}
					class="px-4 py-2.5 rounded-2xl bg-primary hover:bg-primary/90 text-on-primary font-bold text-xs shadow-xs transition-all flex items-center gap-2 cursor-pointer self-start md:self-auto shrink-0"
				>
					<span class="material-symbols-outlined text-base">post_add</span>
					<span>+ Ajukan Pelatihan Baru</span>
				</button>
			</div>

			<!-- 4 KPI Summary Cards Status Usulan -->
			<div class="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
				<div class="p-4 rounded-3xl bg-surface border border-slate-200/60 dark:border-slate-800/60 shadow-xs flex items-center justify-between">
					<div>
						<span class="text-[10px] font-bold text-slate-400 block uppercase tracking-wider">Total Usulan Diajukan</span>
						<p class="text-2xl font-black text-on-surface font-mono mt-0.5">
							{myTrainingRequests.length}
						</p>
					</div>
					<div class="w-10 h-10 rounded-2xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
						<span class="material-symbols-outlined text-lg">list_alt</span>
					</div>
				</div>

				<div class="p-4 rounded-3xl bg-surface border border-slate-200/60 dark:border-slate-800/60 shadow-xs flex items-center justify-between">
					<div>
						<span class="text-[10px] font-bold text-amber-500 block uppercase tracking-wider">Menunggu Review HRD</span>
						<p class="text-2xl font-black text-amber-500 font-mono mt-0.5">
							{myTrainingRequests.filter((r) => r.status === 'PENDING').length}
						</p>
					</div>
					<div class="w-10 h-10 rounded-2xl bg-amber-500/10 text-amber-500 flex items-center justify-center">
						<span class="material-symbols-outlined text-lg">pending</span>
					</div>
				</div>

				<div class="p-4 rounded-3xl bg-surface border border-slate-200/60 dark:border-slate-800/60 shadow-xs flex items-center justify-between">
					<div>
						<span class="text-[10px] font-bold text-emerald-500 block uppercase tracking-wider">Disetujui HRD (Approved)</span>
						<p class="text-2xl font-black text-emerald-500 font-mono mt-0.5">
							{myTrainingRequests.filter((r) => r.status === 'APPROVED').length}
						</p>
					</div>
					<div class="w-10 h-10 rounded-2xl bg-emerald-500/10 text-emerald-500 flex items-center justify-center">
						<span class="material-symbols-outlined text-lg">check_circle</span>
					</div>
				</div>

				<div class="p-4 rounded-3xl bg-surface border border-slate-200/60 dark:border-slate-800/60 shadow-xs flex items-center justify-between">
					<div>
						<span class="text-[10px] font-bold text-orange-500 block uppercase tracking-wider">Ditunda HRD (Hold)</span>
						<p class="text-2xl font-black text-orange-500 font-mono mt-0.5">
							{myTrainingRequests.filter((r) => r.status === 'HOLD').length}
						</p>
					</div>
					<div class="w-10 h-10 rounded-2xl bg-orange-500/10 text-orange-500 flex items-center justify-center">
						<span class="material-symbols-outlined text-lg">pause_circle</span>
					</div>
				</div>
			</div>

			<!-- Toolbar Search & Filter -->
			<div class="p-4 rounded-3xl bg-surface border border-slate-200/60 dark:border-slate-800/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs shadow-xs">
				<div class="relative flex-1 max-w-md">
					<span class="material-symbols-outlined absolute left-3 top-2.5 text-slate-400 text-sm">search</span>
					<input
						type="text"
						bind:value={requestSearchQuery}
						placeholder="Cari nomor usulan, judul pelatihan, atau departemen..."
						class="w-full pl-9 pr-3 py-2 rounded-2xl bg-surface-container border border-slate-200 dark:border-slate-700 text-xs text-on-surface outline-none focus:ring-2 focus:ring-primary"
					/>
				</div>

				<div class="flex items-center gap-2 flex-wrap">
					{#if isAdmin}
						<div class="inline-flex p-1 rounded-2xl bg-surface-container border border-slate-200 dark:border-slate-700 text-xs font-bold">
							<button
								type="button"
								onclick={() => (hrScopeFilter = 'all')}
								class="px-3 py-1.5 rounded-xl transition-all cursor-pointer flex items-center gap-1.5 {hrScopeFilter === 'all' ? 'bg-primary text-on-primary shadow-xs' : 'text-slate-500 hover:text-on-surface'}"
								title="Tampilkan usulan pelatihan seluruh unit/divisi perusahaan"
							>
								<span class="material-symbols-outlined text-xs">domain</span>
								<span>Seluruh Perusahaan</span>
							</button>
							<button
								type="button"
								onclick={() => (hrScopeFilter = 'selected_assessor')}
								class="px-3 py-1.5 rounded-xl transition-all cursor-pointer flex items-center gap-1.5 {hrScopeFilter === 'selected_assessor' ? 'bg-primary text-on-primary shadow-xs' : 'text-slate-500 hover:text-on-surface'}"
								title="Tampilkan hanya usulan dari tim atasan yang dipilih di header"
							>
								<span class="material-symbols-outlined text-xs">person</span>
								<span>Tim Atasan Terpilih</span>
							</button>
						</div>
					{/if}

					<span class="text-slate-400 font-bold">Status:</span>
					<select
						bind:value={requestStatusFilter}
						class="px-3 py-2 rounded-2xl bg-surface-container border border-slate-200 dark:border-slate-700 text-xs text-on-surface font-semibold outline-none"
					>
						<option value="All">Semua Status</option>
						<option value="PENDING">PENDING (Menunggu Review)</option>
						<option value="APPROVED">APPROVED (Disetujui)</option>
						<option value="HOLD">HOLD (Ditunda)</option>
					</select>
				</div>
			</div>

			<!-- Tabel Tracking Request Atasan -->
			<div class="rounded-3xl border border-slate-200/60 dark:border-slate-800/60 overflow-hidden shadow-xs bg-surface">
				<div class="overflow-x-auto">
					<table class="w-full text-xs text-left">
						<thead class="bg-surface-container-high border-b border-slate-200/60 dark:border-slate-800/60 font-bold text-on-surface">
							<tr>
								<th class="p-3">No. Usulan</th>
								<th class="p-3">Judul Pelatihan Diusulkan</th>
								<th class="p-3">Departemen</th>
								<th class="p-3">Kategori</th>
								<th class="p-3 text-center">Urgensi</th>
								<th class="p-3 text-center">Estimasi Peserta</th>
								<th class="p-3 text-center">Target Selesai</th>
								<th class="p-3 text-center">Status HRD</th>
								<th class="p-3">Catatan / Alasan HRD</th>
								<th class="p-3 text-right">Tanggal Usulan</th>
							</tr>
						</thead>
						<tbody class="divide-y divide-slate-200/60 dark:divide-slate-800/60">
							{#each myTrainingRequests as req}
								<tr class="hover:bg-surface-container/40 transition-colors">
									<td class="p-3 font-mono font-bold text-primary whitespace-nowrap">{req.id}</td>
									<td class="p-3">
										<p class="font-bold text-on-surface">{req.trainingTitle}</p>
										{#if req.justification}
											<p class="text-[11px] text-slate-500 mt-0.5 line-clamp-1" title={req.justification}>
												{req.justification}
											</p>
										{/if}
									</td>
									<td class="p-3 text-slate-600 dark:text-slate-300 whitespace-nowrap">{req.deptName}</td>
									<td class="p-3 text-slate-500 whitespace-nowrap">{req.category}</td>
									<td class="p-3 text-center whitespace-nowrap">
										<span class="px-2 py-0.5 rounded-lg text-[10px] font-black uppercase
											{req.urgency === 'CRITICAL' ? 'bg-rose-500/10 text-rose-600 border border-rose-500/20' :
											req.urgency === 'HIGH' ? 'bg-amber-500/10 text-amber-600 border border-amber-500/20' :
											'bg-slate-500/10 text-slate-600 border border-slate-500/20'}">
											{req.urgency}
										</span>
									</td>
									<td class="p-3 text-center font-mono font-bold whitespace-nowrap">
										{req.estimatedParticipants} Orang
									</td>
									<td class="p-3 text-center font-mono text-slate-500 whitespace-nowrap">
										{req.targetCompletionDate || '-'}
									</td>
									<td class="p-3 text-center whitespace-nowrap">
										{#if req.status === 'APPROVED'}
											<span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10.5px] font-black bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
												<span class="material-symbols-outlined text-xs">check_circle</span>
												<span>APPROVED</span>
											</span>
										{:else if req.status === 'HOLD'}
											<span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10.5px] font-black bg-orange-500/15 text-orange-700 dark:text-orange-300 border border-orange-500/30">
												<span class="material-symbols-outlined text-xs">pause_circle</span>
												<span>HOLD</span>
											</span>
										{:else}
											<span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10.5px] font-black bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
												<span class="material-symbols-outlined text-xs">pending</span>
												<span>PENDING</span>
											</span>
										{/if}
									</td>
									<td class="p-3 max-w-[220px]">
										{#if req.hrdNotes}
											<div class="p-2 rounded-xl bg-surface-container border border-slate-200 dark:border-slate-700 text-[11px] text-on-surface">
												<p class="font-bold text-[10px] text-slate-400 mb-0.5">Catatan HRD:</p>
												<p class="line-clamp-2" title={req.hrdNotes}>{req.hrdNotes}</p>
											</div>
										{:else}
											<span class="text-slate-400 italic text-[11px]">- Menunggu feedback -</span>
										{/if}
									</td>
									<td class="p-3 text-right font-mono text-slate-500 text-[11px] whitespace-nowrap">
										{req.createdAt || '-'}
									</td>
								</tr>
							{/each}

							{#if myTrainingRequests.length === 0}
								<tr>
									<td colspan="10" class="p-10 text-center text-slate-400">
										<span class="material-symbols-outlined text-4xl block mb-2 text-slate-300">playlist_remove</span>
										<p class="font-bold text-sm">Belum ada usulan pelatihan yang diajukan.</p>
										<p class="text-xs text-slate-500 mt-1">Gunakan tombol "+ Ajukan Pelatihan Baru" di atas untuk merekomendasikan program ke HRD.</p>
									</td>
								</tr>
							{/if}
						</tbody>
					</table>
				</div>
			</div>
		</div>
	{/if}
</div>

<!-- Modal Rubrik Indikator Level 1-5 -->
{#if isRubricModalOpen && selectedCompForRubric}
	<div class="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
		<div class="bg-surface rounded-3xl border border-slate-200 dark:border-slate-800 shadow-2xl w-full max-w-xl overflow-hidden p-6 space-y-4 animate-in zoom-in-95 duration-150">
			<div class="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
				<div>
					<div class="flex items-center gap-2">
						<span class="font-mono text-xs font-black text-indigo-400">[{selectedCompForRubric.code}]</span>
						<h3 class="font-black text-base text-on-surface">{selectedCompForRubric.name}</h3>
					</div>
					<p class="text-xs text-on-surface-variant">{selectedCompForRubric.aspect} — Kamus Kompetensi PT BCS</p>
				</div>
				<button type="button" onclick={() => (isRubricModalOpen = false)} class="w-8 h-8 rounded-full bg-surface-container flex items-center justify-center text-slate-400 hover:text-slate-600 cursor-pointer">
					<span class="material-symbols-outlined text-lg">close</span>
				</button>
			</div>

			<div class="space-y-2.5 max-h-[60vh] overflow-y-auto pr-1">
				{#each selectedCompForRubric.levelIndicators as ind}
					<div class="p-3.5 rounded-2xl bg-surface-container border border-slate-200/60 dark:border-slate-800/60 flex items-start gap-3">
						<span class="px-2.5 py-1 rounded-xl text-xs font-mono font-black bg-indigo-500 text-white shadow-xs">
							Lvl {ind.level}
						</span>
						<p class="text-xs text-on-surface leading-relaxed flex-1">{ind.desc || 'Indikator perilaku standar.'}</p>
					</div>
				{/each}
			</div>

			<div class="flex justify-end pt-3 border-t border-slate-200 dark:border-slate-800">
				<button type="button" onclick={() => (isRubricModalOpen = false)} class="px-5 py-2 rounded-xl bg-primary text-on-primary text-xs font-bold shadow-xs hover:opacity-90 cursor-pointer">
					Tutup
				</button>
			</div>
		</div>
	</div>
{/if}

<!-- Modal Form Evaluasi Pasca-Training 3 Bulan (Level 3: Behavior) -->
{#if isL3ModalOpen && selectedL3Eval}
	<div class="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
		<div class="bg-surface rounded-3xl border border-slate-200 dark:border-slate-800 shadow-2xl w-full max-w-3xl overflow-hidden p-6 space-y-5 animate-in zoom-in-95 duration-150 my-8 max-h-[92vh] flex flex-col">
			<!-- Header Modal -->
			<div class="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800 shrink-0">
				<div>
					<div class="flex items-center gap-2">
						<span class="material-symbols-outlined text-blue-500 text-xl">psychology</span>
						<h3 class="font-black text-base text-on-surface">Evaluasi Perilaku Kerja 3 Bulan (Level 3: Behavior)</h3>
					</div>
					<p class="text-xs text-on-surface-variant mt-0.5">
						Observasi perubahan sikap, pengetahuan, dan keterampilan kerja setelah 3 bulan di lapangan pasca-training
					</p>
				</div>
				<button type="button" onclick={() => (isL3ModalOpen = false)} class="w-8 h-8 rounded-full bg-surface-container flex items-center justify-center text-slate-400 hover:text-slate-600 cursor-pointer">
					<span class="material-symbols-outlined text-lg">close</span>
				</button>
			</div>

			<form
				method="POST"
				action="?/submitEvaluationL3"
				use:enhance={() => {
					isSubmitting = true;
					return async ({ result, update }) => {
						isSubmitting = false;
						if (result.type === 'success') {
							notifySuccess(result.data?.message || 'Evaluasi Level 3 Behavior berhasil disimpan!');
							isL3ModalOpen = false;
						} else {
							notifyError(result.data?.message || 'Gagal menyimpan evaluasi.');
						}
						await update();
					};
				}}
				class="space-y-5 overflow-y-auto pr-1 flex-1"
			>
				<input type="hidden" name="evalId" value={selectedL3Eval.id} />
				<input type="hidden" name="assessorName" value={currentAssessor?.name || currentUser?.name || 'Supervisor'} />
				<input type="hidden" name="answers" value={JSON.stringify(l3AnswersMap)} />

				<!-- Info Box Karyawan & Kursus -->
				<div class="p-3.5 rounded-2xl bg-surface-container border border-slate-200/60 dark:border-slate-800/60 space-y-1">
					<div class="flex justify-between items-start">
						<div>
							<h4 class="text-xs font-black text-on-surface">{selectedL3Eval.employeeName}</h4>
							<p class="text-[11px] font-mono text-on-surface-variant">{selectedL3Eval.payrollId} • {selectedL3Eval.positionTitle} ({selectedL3Eval.department})</p>
						</div>
						<span class="px-2 py-0.5 rounded-md text-[10px] font-bold bg-blue-500/10 text-blue-500">
							Fase Observasi H+3 Bulan
						</span>
					</div>
					<div class="pt-1.5 border-t border-slate-200/50 dark:border-slate-700/50 flex items-center justify-between text-xs">
						<p class="font-semibold text-primary">{selectedL3Eval.courseTitle}</p>
						<span class="text-slate-400 font-mono text-[11px]">Selesai: {selectedL3Eval.trainingCompletedAt || '-'}</span>
					</div>
				</div>

				<!-- Panduan Skala Penilaian -->
				<div class="p-3 rounded-xl bg-blue-500/5 border border-blue-500/15 flex items-center justify-between text-xs">
					<div class="flex items-center gap-2 text-blue-600 dark:text-blue-400 font-bold">
						<span class="material-symbols-outlined text-base">info</span>
						<span>Panduan Skala Penilaian (1–3):</span>
					</div>
					<div class="flex items-center gap-3 text-[11px]">
						<span class="px-2 py-0.5 rounded bg-surface border border-slate-200 text-slate-600 dark:text-slate-300"><strong>1</strong>: Tidak Lebih Baik</span>
						<span class="px-2 py-0.5 rounded bg-surface border border-slate-200 text-slate-600 dark:text-slate-300"><strong>2</strong>: Sedikit Berubah</span>
						<span class="px-2 py-0.5 rounded bg-surface border border-slate-200 text-slate-600 dark:text-slate-300"><strong>3</strong>: Lebih Baik</span>
					</div>
				</div>

				<!-- 15 Butir Pertanyaan (3 Aspek) -->
				{#each l3BehaviorQuestions as grp, gIdx}
					<div class="space-y-3 p-4 rounded-2xl bg-surface-container-high/60 border border-slate-200/60 dark:border-slate-800/60">
						<div class="flex items-center justify-between pb-2 border-b border-slate-200/60 dark:border-slate-700/60">
							<div>
								<h5 class="text-xs font-black uppercase tracking-wider text-on-surface">
									{gIdx + 1}. Aspek {grp.aspect}
								</h5>
								<p class="text-[11px] text-slate-400">{grp.description}</p>
							</div>
							<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-primary/10 text-primary">
								5 Indikator
							</span>
						</div>

						<div class="space-y-2.5">
							{#each grp.items as q, qIdx}
								<div class="p-3 rounded-xl bg-surface border border-slate-200 dark:border-slate-700 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
									<div class="text-xs font-bold text-on-surface flex-1">
										<span class="text-primary font-mono mr-1.5">{qIdx + 1}.</span> {q.label}
									</div>
									<div class="flex items-center gap-1.5 shrink-0">
										{#each l3LikertOptions as opt}
											<button
												type="button"
												onclick={() => (l3AnswersMap[q.id] = opt.value)}
												class="px-2.5 py-1.5 rounded-xl text-xs font-bold transition-all border cursor-pointer whitespace-nowrap
												{l3AnswersMap[q.id] === opt.value
													? 'bg-blue-600 text-white border-blue-600 shadow-xs scale-102'
													: 'bg-surface-container border-slate-200 dark:border-slate-700 text-slate-400 hover:text-on-surface'}"
												title={opt.desc}
											>
												{opt.label}
											</button>
										{/each}
									</div>
								</div>
							{/each}
						</div>
					</div>
				{/each}

				<!-- Saran & Masukan Atasan -->
				<div class="space-y-1.5">
					<label class="text-xs font-bold text-on-surface block">
						Saran & Masukan Atasan Terhadap Program Pelatihan di Atas
					</label>
					<textarea
						name="feedback"
						bind:value={l3Feedback}
						rows="3"
						placeholder="Berikan saran masukan konstruktif untuk penyelenggaraan judul pelatihan terkait di masa depan..."
						class="w-full p-3 rounded-2xl bg-surface border border-slate-200 dark:border-slate-700 text-xs text-on-surface outline-none focus:ring-2 focus:ring-blue-500"
					></textarea>
				</div>

				<div class="flex justify-end gap-2.5 pt-3 border-t border-slate-200 dark:border-slate-800 shrink-0">
					<button
						type="button"
						onclick={() => (isL3ModalOpen = false)}
						class="px-4 py-2 rounded-xl bg-surface-container text-xs font-bold hover:bg-surface-container-high cursor-pointer"
					>
						Batal
					</button>
					<button
						type="submit"
						disabled={isSubmitting}
						class="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
					>
						<span class="material-symbols-outlined text-sm">save</span>
						<span>{isSubmitting ? 'Menyimpan...' : 'Simpan Evaluasi Level 3'}</span>
					</button>
				</div>
			</form>
		</div>
	</div>
{/if}

<!-- Modal Form Evaluasi Dampak Bisnis 3 Bulan (Level 4 Post-Test - Komparasi Before vs After) -->
{#if isL4ModalOpen && selectedL4Eval}
	{@const catConfig = preSkillCategoryDefinitions[l4PostSkillCategory] || preSkillCategoryDefinitions['Technical Skill']}
	<div class="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
		<div class="bg-surface rounded-3xl border border-slate-200 dark:border-slate-800 shadow-2xl w-full max-w-3xl overflow-hidden p-6 space-y-5 animate-in zoom-in-95 duration-150 my-8 max-h-[92vh] flex flex-col">
			<!-- Header Modal -->
			<div class="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800 shrink-0">
				<div>
					<div class="flex items-center gap-2">
						<span class="material-symbols-outlined text-amber-500 text-xl">trending_up</span>
						<h3 class="font-black text-base text-on-surface">Evaluasi Hasil Bisnis 3 Bulan (Level 4 Post-Test)</h3>
					</div>
					<p class="text-xs text-on-surface-variant mt-0.5">
						Komparasi langsung hasil nyata kondisi Sebelum (Pre-Test) vs Sesudah (Post-Test) 3 bulan pelatihan
					</p>
				</div>
				<button type="button" onclick={() => (isL4ModalOpen = false)} class="w-8 h-8 rounded-full bg-surface-container flex items-center justify-center text-slate-400 hover:text-slate-600 cursor-pointer">
					<span class="material-symbols-outlined text-lg">close</span>
				</button>
			</div>

			<form
				method="POST"
				action="?/submitEvaluationL4"
				use:enhance={() => {
					isSubmitting = true;
					return async ({ result, update }) => {
						isSubmitting = false;
						if (result.type === 'success') {
							notifySuccess(result.data?.message || 'Evaluasi Level 4 Post-Test berhasil disimpan!');
							isL4ModalOpen = false;
						} else {
							notifyError(result.data?.message || 'Gagal menyimpan evaluasi.');
						}
						await update();
					};
				}}
				class="space-y-5 overflow-y-auto pr-1 flex-1"
			>
				<input type="hidden" name="evalId" value={selectedL4Eval.id} />
				<input type="hidden" name="assessorName" value={currentAssessor?.name || currentUser?.name || 'Supervisor'} />
				<input type="hidden" name="skillCategory" value={l4PostSkillCategory} />
				<input type="hidden" name="metrics" value={JSON.stringify(l4PostMetrics)} />

				<!-- Info Box Karyawan & Kursus -->
				<div class="p-3.5 rounded-2xl bg-surface-container border border-slate-200/60 dark:border-slate-800/60 space-y-1">
					<div class="flex justify-between items-start">
						<div>
							<h4 class="text-xs font-black text-on-surface">{selectedL4Eval.employeeName}</h4>
							<p class="text-[11px] font-mono text-on-surface-variant">{selectedL4Eval.payrollId} • {selectedL4Eval.positionTitle} ({selectedL4Eval.department})</p>
						</div>
						<span class="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-500/10 text-amber-600">
							H+90 Hari Observasi Lapangan
						</span>
					</div>
					<div class="pt-1.5 border-t border-slate-200/50 dark:border-slate-700/50 flex items-center justify-between text-xs">
						<p class="font-semibold text-primary">{selectedL4Eval.courseTitle}</p>
						<span class="text-slate-400 font-mono text-[11px]">Selesai: {selectedL4Eval.trainingCompletedAt || '-'}</span>
					</div>
				</div>

				<!-- Kategori Skill Switcher (4 Tab Kategori Sesuai Master Spreadsheet) -->
				<div class="space-y-2">
					<div class="flex items-center justify-between">
						<label class="text-xs font-black uppercase tracking-wider text-on-surface">Pilih Kategori Keahlian (Skill Category) *</label>
						<span class="text-[11px] text-slate-400">Pilih kategori yang paling dominan dalam evaluasi ini</span>
					</div>
					<div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
						{#each (Object.keys(preSkillCategoryDefinitions) as Array<'Technical Skill' | 'Soft Skill' | 'Safety' | 'Hard Skill'>) as catKey}
							{@const itemCat = preSkillCategoryDefinitions[catKey]}
							<button
								type="button"
								onclick={() => (l4PostSkillCategory = catKey)}
								class="p-2.5 rounded-2xl border text-left transition-all cursor-pointer flex flex-col items-start gap-1.5
								{l4PostSkillCategory === catKey
									? 'bg-amber-600 text-white border-amber-600 shadow-xs'
									: 'bg-surface border-slate-200 dark:border-slate-700 text-on-surface hover:bg-surface-container'}"
							>
								<div class="flex items-center gap-1.5">
									<span class="material-symbols-outlined text-base {l4PostSkillCategory === catKey ? 'text-white' : 'text-amber-500'}">
										{itemCat.icon}
									</span>
									<span class="text-xs font-black leading-tight">{itemCat.label}</span>
								</div>
								<span class="text-[10px] {l4PostSkillCategory === catKey ? 'text-amber-100' : 'text-slate-400'} line-clamp-1">
									{itemCat.description}
								</span>
							</button>
						{/each}
					</div>
				</div>

				<!-- 4 Indikator Metrik P1–P4 (Level 4 Post-Test: Hasil 3 Bulan) -->
				<div class="space-y-3 p-4 rounded-2xl bg-surface-container-high/60 border border-slate-200/60 dark:border-slate-800/60">
					<div class="flex items-center justify-between pb-2 border-b border-slate-200/60 dark:border-slate-700/60">
						<div class="flex items-center gap-2">
							<span class="material-symbols-outlined text-amber-500 text-lg">{catConfig.icon}</span>
							<div>
								<h5 class="text-xs font-black uppercase tracking-wider text-on-surface">
									4 Indikator Hasil Nyata (Post-Test): {catConfig.label}
								</h5>
								<p class="text-[11px] text-slate-400">Pencapaian aktual selama 3 bulan terakhir dikomparasikan dengan baseline sebelum pelatihan.</p>
							</div>
						</div>
						<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-600">
							Post-Test
						</span>
					</div>

					<div class="grid grid-cols-1 md:grid-cols-2 gap-3.5 pt-1">
						{#each catConfig.metrics as metric, idx}
							{@const dir = metric.direction || 'decrease'}
							{@const rule = metric.ruleType || dir}
							{@const preVal = selectedL4Eval.l4PreSkillCategory === l4PostSkillCategory ? selectedL4Eval.l4PreMetrics?.[metric.id] : undefined}
							{@const postVal = l4PostMetrics[metric.id]}
							{@const preOpt = getL4Option(rule, preVal)}
							{@const postOpt = getL4Option(rule, postVal)}
							<div class="p-3.5 rounded-2xl bg-surface border border-slate-200 dark:border-slate-700 space-y-2.5 flex flex-col justify-between">
								<div class="space-y-2">
									<div class="flex items-start justify-between gap-2">
										<label class="text-xs font-bold text-on-surface leading-snug">
											{metric.descPost}
										</label>
										<span class="px-2 py-0.5 rounded-full text-[9px] font-bold shrink-0 {dir === 'increase' ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20' : 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20'}">
											{dir === 'increase' ? 'Target: Meningkat' : 'Target: Menurun'}
										</span>
									</div>

									<!-- Referensi Ringkas Baseline Pre-Test -->
									<div class="p-2 rounded-xl bg-surface-container-low border border-slate-200/60 dark:border-slate-700/60 flex items-center justify-between text-[11px]">
										<span class="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
											<span class="material-symbols-outlined text-xs">history</span>
											<span>Baseline Pre-Test:</span>
										</span>
										{#if preOpt}
											<span class="px-2 py-0.5 rounded-lg border font-bold text-[10px] inline-flex items-center gap-1 {preOpt.badgeClass}">
												<span class="material-symbols-outlined text-xs">star</span>
												<span>{preOpt.category}</span>
												<span class="text-slate-500 dark:text-slate-400 font-mono text-[9px]">({preOpt.range})</span>
											</span>
										{:else}
											<span class="text-[10px] font-mono text-slate-400">
												{preVal !== undefined && preVal !== '' ? `Skor ${preVal}` : 'Belum Diisi'}
											</span>
										{/if}
									</div>

									<!-- Dropdown Skor 1-5 Berdasarkan Pedoman Penilaian (Post-Test) -->
									<div class="space-y-1.5 pt-0.5">
										<div class="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400">
											<span class="flex items-center gap-1">
												<span class="material-symbols-outlined text-xs">update</span>
												<span>Hasil Sesudah (3 Bulan) *</span>
											</span>
										</div>
										<div class="relative">
											<select
												bind:value={l4PostMetrics[metric.id]}
												required
												class="w-full px-3 py-2 rounded-xl bg-surface-container-low border border-slate-300 dark:border-slate-600 text-xs font-bold text-on-surface outline-none focus:ring-2 focus:ring-amber-500 cursor-pointer"
											>
												<option value="" disabled>-- Pilih Pedoman Kejadian --</option>
												{#each l4PedomanRules[rule] || l4PedomanRules[dir] as opt}
													<option value={opt.score}>
														{opt.category} ({opt.range})
													</option>
												{/each}
											</select>
										</div>

										<!-- Live Badge Kategori & Rentang Kejadian -->
										<div class="flex items-center justify-between gap-1.5 pt-0.5 text-[11px] min-h-[22px]">
											{#if postOpt}
												<span class="px-2 py-0.5 rounded-lg border font-bold text-[10px] inline-flex items-center gap-1 {postOpt.badgeClass}">
													<span class="material-symbols-outlined text-xs">star</span>
													<span>{postOpt.category}</span>
												</span>
												<span class="text-slate-500 dark:text-slate-400 font-mono text-[10px]">
													Frekuensi: <strong>{postOpt.range}</strong>
												</span>
											{:else}
												<span class="text-[10px] text-slate-400 italic">Pilih pedoman kejadian</span>
											{/if}
										</div>
									</div>
								</div>

								<!-- Delta Indikator Perubahan -->
								{#if preOpt && postOpt}
									{@const diff = postOpt.score - preOpt.score}
									<div class="flex items-center justify-between gap-1 text-[10px] font-semibold pt-1.5 border-t border-slate-100 dark:border-slate-800">
										<div class="flex items-center gap-1">
											<span class="text-slate-400">Dampak:</span>
											<span class="font-mono font-black {diff > 0 ? 'text-emerald-500' : diff < 0 ? 'text-rose-500' : 'text-slate-400'}">
												{diff > 0 ? `+${diff}` : diff} Skor
											</span>
											<span class="text-[9px] text-slate-400">
												({preOpt.category} &rarr; {postOpt.category})
											</span>
										</div>
										<span class="text-[9px] font-black px-1.5 py-0.5 rounded-full {diff > 0 ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' : diff < 0 ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400' : 'bg-slate-500/10 text-slate-500'}">
											{diff > 0 ? '▲ Peningkatan' : diff < 0 ? '▼ Penurunan' : '■ Stabil'}
										</span>
									</div>
								{:else if preVal !== undefined && preVal !== '' && postVal !== '' && !isNaN(Number(postVal)) && !isNaN(Number(preVal))}
									{@const diff = Number(postVal) - Number(preVal)}
									<div class="flex items-center justify-between gap-1 text-[10px] font-semibold pt-1 border-t border-slate-100 dark:border-slate-800">
										<span class="text-slate-400">Perubahan: {diff > 0 ? `+${diff}` : diff} Skor</span>
										<span class="text-[9px] text-slate-400">({preVal} &rarr; {postVal})</span>
									</div>
								{/if}
							</div>
						{/each}
					</div>
				</div>

				<!-- Catatan & Rekomendasi Evaluasi Akhir -->
				<div class="space-y-1.5">
					<label class="text-xs font-bold text-on-surface block">
						Rekomendasi / Catatan Evaluasi Dampak Akhir
					</label>
					<textarea
						name="notes"
						bind:value={l4PostNotes}
						rows="2"
						placeholder="Tuliskan evaluasi komprehensif, rekomendasi penugasan baru, atau kelanjutan jenjang karir bawahan..."
						class="w-full p-3 rounded-2xl bg-surface border border-slate-200 dark:border-slate-700 text-xs text-on-surface outline-none focus:ring-2 focus:ring-amber-500"
					></textarea>
				</div>

				<div class="flex justify-end gap-2.5 pt-3 border-t border-slate-200 dark:border-slate-800 shrink-0">
					<button
						type="button"
						onclick={() => (isL4ModalOpen = false)}
						class="px-4 py-2 rounded-xl bg-surface-container text-xs font-bold hover:bg-surface-container-high cursor-pointer"
					>
						Batal
					</button>
					<button
						type="submit"
						disabled={isSubmitting}
						class="px-5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
					>
						<span class="material-symbols-outlined text-sm">save</span>
						<span>{isSubmitting ? 'Menyimpan...' : 'Simpan Evaluasi Level 4 Post-Test'}</span>
					</button>
				</div>
			</form>
		</div>
	</div>
{/if}

<!-- Modal Form Evaluasi Baseline 3 Bulan Sebelum Training (Level 4 Pre-Test) -->
{#if isL4PreModalOpen && selectedL4PreEval}
	{@const catConfig = preSkillCategoryDefinitions[l4PreSkillCategory] || preSkillCategoryDefinitions['Technical Skill']}
	{@const remaining = getPreRemainingDays(selectedL4PreEval.l4PreDueDate)}
	<div class="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
		<div class="bg-surface rounded-3xl border border-slate-200 dark:border-slate-800 shadow-2xl w-full max-w-2xl overflow-hidden p-6 space-y-5 animate-in zoom-in-95 duration-150 my-8 max-h-[92vh] flex flex-col">
			<!-- Header Modal -->
			<div class="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800 shrink-0">
				<div>
					<div class="flex items-center gap-2">
						<span class="material-symbols-outlined text-indigo-500 text-xl">history_edu</span>
						<h3 class="font-black text-base text-on-surface">Evaluasi Baseline 3 Bulan Pra-Training (Level 4 Pre-Test)</h3>
					</div>
					<p class="text-xs text-on-surface-variant mt-0.5">
						Data kondisi kerja riil karyawan dalam 3 bulan <em>sebelum</em> mengikuti pelatihan (Tenggat SLA: 10 Hari)
					</p>
				</div>
				<button type="button" onclick={() => (isL4PreModalOpen = false)} class="w-8 h-8 rounded-full bg-surface-container flex items-center justify-center text-slate-400 hover:text-slate-600 cursor-pointer">
					<span class="material-symbols-outlined text-lg">close</span>
				</button>
			</div>

			<!-- Body Modal (Scrollable) -->
			<form
				method="POST"
				action="?/submitEvaluationL4PreTest"
				use:enhance={() => {
					isSubmitting = true;
					return async ({ result, update }) => {
						isSubmitting = false;
						if (result.type === 'success') {
							notifySuccess(result.data?.message || 'Evaluasi Level 4 Pre-Test berhasil disimpan!');
							isL4PreModalOpen = false;
						} else {
							notifyError(result.data?.message || 'Gagal menyimpan evaluasi Pre-Test.');
						}
						await update();
					};
				}}
				class="space-y-5 overflow-y-auto pr-1 flex-1"
			>
				<input type="hidden" name="evalId" value={selectedL4PreEval.id} />
				<input type="hidden" name="assessorName" value={currentAssessor?.name || currentUser?.name || 'Supervisor'} />
				<input type="hidden" name="skillCategory" value={l4PreSkillCategory} />
				<input type="hidden" name="metrics" value={JSON.stringify(l4PreMetrics)} />

				<!-- Info Box Karyawan & Training -->
				<div class="p-4 rounded-2xl bg-surface-container border border-slate-200/60 dark:border-slate-800/60 space-y-2">
					<div class="flex flex-col sm:flex-row justify-between sm:items-center gap-2">
						<div>
							<h4 class="text-sm font-black text-on-surface">{selectedL4PreEval.employeeName}</h4>
							<p class="text-xs font-mono text-on-surface-variant">{selectedL4PreEval.payrollId} • {selectedL4PreEval.positionTitle} ({selectedL4PreEval.department})</p>
						</div>
						<div>
							{#if remaining.isOverdue}
								<span class="px-2.5 py-1 rounded-full text-xs font-black bg-rose-500/15 text-rose-600 dark:text-rose-400 inline-flex items-center gap-1 animate-pulse">
									<span class="material-symbols-outlined text-sm">warning</span>
									<span>Terlambat {remaining.days} Hari</span>
								</span>
							{:else}
								<span class="px-2.5 py-1 rounded-full text-xs font-black bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 inline-flex items-center gap-1">
									<span class="material-symbols-outlined text-sm">schedule</span>
									<span>Sisa {remaining.days} Hari</span>
								</span>
							{/if}
						</div>
					</div>
					<div class="pt-2 border-t border-slate-200/50 dark:border-slate-700/50 flex flex-wrap items-center justify-between gap-2 text-xs">
						<div class="text-primary font-semibold">
							<span class="text-slate-400">Pelatihan:</span> {selectedL4PreEval.courseTitle}
						</div>
						<div class="text-slate-400 font-mono text-[11px]">
							Selesai: <strong class="text-on-surface">{selectedL4PreEval.trainingCompletedAt || '-'}</strong> | Jatuh Tempo: <strong class="text-indigo-600">{selectedL4PreEval.l4PreDueDate || '-'}</strong>
						</div>
					</div>
				</div>

				<!-- Kategori Skill Switcher (4 Tab Kategori Sesuai Spreadsheet) -->
				<div class="space-y-2">
					<div class="flex items-center justify-between">
						<label class="text-xs font-black uppercase tracking-wider text-on-surface">Pilih Kategori Keahlian (Skill Category) *</label>
						<span class="text-[11px] text-slate-400">Pilih kategori yang paling dominan dalam pelatihan ini</span>
					</div>
					<div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
						{#each (Object.keys(preSkillCategoryDefinitions) as Array<'Technical Skill' | 'Soft Skill' | 'Safety' | 'Hard Skill'>) as catKey}
							{@const itemCat = preSkillCategoryDefinitions[catKey]}
							<button
								type="button"
								onclick={() => (l4PreSkillCategory = catKey)}
								class="p-2.5 rounded-2xl border text-left transition-all cursor-pointer flex flex-col items-start gap-1.5
								{l4PreSkillCategory === catKey
									? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
									: 'bg-surface border-slate-200 dark:border-slate-700 text-on-surface hover:bg-surface-container'}"
							>
								<div class="flex items-center gap-1.5">
									<span class="material-symbols-outlined text-base {l4PreSkillCategory === catKey ? 'text-white' : 'text-indigo-500'}">
										{itemCat.icon}
									</span>
									<span class="text-xs font-black leading-tight">{itemCat.label}</span>
								</div>
								<span class="text-[10px] {l4PreSkillCategory === catKey ? 'text-indigo-100' : 'text-slate-400'} line-clamp-1">
									{itemCat.description}
								</span>
							</button>
						{/each}
					</div>
				</div>

				<!-- 4 Indikator Metrik P1–P4 Sesuai Master Spreadsheet -->
				<div class="space-y-3 p-4 rounded-2xl bg-surface-container-high/60 border border-slate-200/60 dark:border-slate-800/60">
					<div class="flex items-center gap-2 pb-2 border-b border-slate-200/60 dark:border-slate-700/60">
						<span class="material-symbols-outlined text-indigo-500 text-lg">{catConfig.icon}</span>
						<div>
							<h5 class="text-xs font-black text-on-surface">4 Indikator Pengukuran Baseline: {catConfig.label}</h5>
							<p class="text-[11px] text-slate-400">Kondisi aktual rata-rata dalam rentang 3 bulan <em>sebelum</em> training dimulai.</p>
						</div>
					</div>

					<div class="grid grid-cols-1 md:grid-cols-2 gap-3.5 pt-1">
						{#each catConfig.metrics as metric, idx}
							{@const dir = metric.direction || 'decrease'}
							{@const rule = metric.ruleType || dir}
							{@const selectedOpt = getL4Option(rule, l4PreMetrics[metric.id])}
							<div class="p-3.5 rounded-2xl bg-surface border border-slate-200 dark:border-slate-700 space-y-2 flex flex-col justify-between">
								<div class="flex items-start justify-between gap-2">
									<label class="text-xs font-bold text-on-surface leading-snug">
										{metric.descPre}
									</label>
									<span class="px-2 py-0.5 rounded-full text-[9px] font-bold shrink-0 {dir === 'increase' ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20' : 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20'}">
										{dir === 'increase' ? 'Target: Meningkat' : 'Target: Menurun'}
									</span>
								</div>

								<!-- Dropdown Skor 1-5 Berdasarkan Pedoman Penilaian -->
								<div class="space-y-1.5 pt-1">
									<div class="relative">
										<select
											bind:value={l4PreMetrics[metric.id]}
											required
											class="w-full px-3 py-2 rounded-xl bg-surface-container-low border border-slate-300 dark:border-slate-600 text-xs font-bold text-on-surface outline-none focus:ring-2 focus:ring-indigo-500 cursor-pointer"
										>
											<option value="" disabled>-- Pilih Pedoman Kejadian --</option>
											{#each l4PedomanRules[rule] || l4PedomanRules[dir] as opt}
												<option value={opt.score}>
													{opt.category} ({opt.range})
												</option>
											{/each}
										</select>
									</div>

									<!-- Live Badge Kategori & Rentang Kejadian -->
									<div class="flex items-center justify-between gap-1.5 pt-0.5 text-[11px] min-h-[22px]">
										{#if selectedOpt}
											<span class="px-2 py-0.5 rounded-lg border font-bold text-[10px] inline-flex items-center gap-1 {selectedOpt.badgeClass}">
												<span class="material-symbols-outlined text-xs">star</span>
												<span>{selectedOpt.category}</span>
											</span>
											<span class="text-slate-500 dark:text-slate-400 font-mono text-[10px]">
												Frekuensi: <strong>{selectedOpt.range}</strong>
											</span>
										{:else}
											<span class="text-[10px] text-slate-400 italic">Pilih pedoman kejadian</span>
										{/if}
									</div>
								</div>
							</div>
						{/each}
					</div>
				</div>

				<!-- Catatan Observasi Tambahan -->
				<div class="space-y-1.5">
					<label class="text-xs font-bold text-on-surface block">
						Catatan Observasi Kondisi Pra-Pelatihan (Opsional)
					</label>
					<textarea
						name="notes"
						bind:value={l4PreNotes}
						rows="2"
						placeholder="Uraikan catatan kondisi kerja spesifik karyawan sebelum mengikuti pelatihan ini..."
						class="w-full p-3 rounded-2xl bg-surface border border-slate-200 dark:border-slate-700 text-xs text-on-surface outline-none focus:ring-2 focus:ring-indigo-500"
					></textarea>
				</div>

				<!-- Action Buttons -->
				<div class="flex justify-end gap-2.5 pt-3 border-t border-slate-200 dark:border-slate-800 shrink-0">
					<button
						type="button"
						onclick={() => (isL4PreModalOpen = false)}
						class="px-4 py-2 rounded-xl bg-surface-container text-xs font-bold hover:bg-surface-container-high cursor-pointer"
					>
						Batal
					</button>
					<button
						type="submit"
						disabled={isSubmitting}
						class="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
					>
						<span class="material-symbols-outlined text-sm">save</span>
						<span>{isSubmitting ? 'Menyimpan Baseline...' : 'Simpan Evaluasi Level 4 Pre-Test'}</span>
					</button>
				</div>
			</form>
		</div>
	</div>
{/if}

<!-- Modal Form Pengajuan Kebutuhan Pelatihan oleh Atasan -->
{#if isTrainingRequestModalOpen}
	<div class="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
		<div class="bg-surface rounded-3xl border border-slate-200 dark:border-slate-800 shadow-2xl w-full max-w-lg overflow-hidden p-6 space-y-4 animate-in zoom-in-95 duration-150">
			<div class="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
				<div>
					<div class="flex items-center gap-2">
						<span class="material-symbols-outlined text-primary text-xl">post_add</span>
						<h3 class="font-black text-base text-on-surface">Form Pengajuan Pelatihan Tim ke HRD</h3>
					</div>
					<p class="text-xs text-on-surface-variant mt-0.5">
						Usulkan materi pelatihan yang dibutuhkan bawahan langsung untuk ditinjau HRD
					</p>
				</div>
				<button
					type="button"
					onclick={() => (isTrainingRequestModalOpen = false)}
					class="w-8 h-8 rounded-full bg-surface-container flex items-center justify-center text-slate-400 hover:text-on-surface cursor-pointer"
				>
					<span class="material-symbols-outlined text-sm">close</span>
				</button>
			</div>

			<form
				method="POST"
				action="?/submitTrainingRequest"
				use:enhance={() => {
					isSubmitting = true;
					return async ({ result, update }) => {
						isSubmitting = false;
						if (result.type === 'success') {
							notifySuccess((result.data as any)?.message || 'Usulan pelatihan berhasil dikirimkan ke HRD!');
							isTrainingRequestModalOpen = false;
							await update();
						} else {
							notifyError((result.data as any)?.message || 'Gagal mengirim usulan pelatihan.');
						}
					};
				}}
				class="space-y-4"
			>
				<input type="hidden" name="requestedBy" value={currentAssessor?.name || currentUser?.nama_karyawan || currentUser?.name || 'Supervisor'} />

				<div class="grid grid-cols-2 gap-3">
					<div>
						<label class="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">Pengusul</label>
						<input
							type="text"
							value={currentAssessor?.name || currentUser?.nama_karyawan || currentUser?.name || 'Supervisor'}
							disabled
							class="w-full px-3 py-2 rounded-xl bg-surface-container border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-500 cursor-not-allowed"
						/>
					</div>
					<div>
						<label class="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">Departemen *</label>
						<input
							type="text"
							name="deptName"
							bind:value={requestFormDept}
							required
							class="w-full px-3 py-2 rounded-xl bg-surface border border-slate-200 dark:border-slate-700 text-xs text-on-surface outline-none focus:ring-2 focus:ring-primary"
						/>
					</div>
				</div>

				<div>
					<label class="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">Judul Pelatihan yang Diusulkan *</label>
					<input
						type="text"
						name="trainingTitle"
						bind:value={requestFormTitle}
						placeholder="Misal: Sertifikasi Operator Forklift / Defensive Driving Euro 4"
						required
						class="w-full px-3 py-2 rounded-xl bg-surface border border-slate-200 dark:border-slate-700 text-xs text-on-surface outline-none focus:ring-2 focus:ring-primary"
					/>
				</div>

				<div class="grid grid-cols-2 gap-3">
					<div>
						<label class="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">Kategori Pelatihan</label>
						<select
							name="category"
							bind:value={requestFormCategory}
							class="w-full px-3 py-2 rounded-xl bg-surface border border-slate-200 dark:border-slate-700 text-xs text-on-surface outline-none focus:ring-2 focus:ring-primary font-semibold"
						>
							<option value="Technical Competency">Technical Competency</option>
							<option value="Safety & K3 Compliance">Safety & K3 Compliance</option>
							<option value="Soft Skills & Service">Soft Skills & Service</option>
							<option value="Leadership & SPV">Leadership & SPV</option>
							<option value="Operasional Lapangan">Operasional Lapangan</option>
						</select>
					</div>
					<div>
						<label class="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">Tingkat Urgensi</label>
						<select
							name="urgency"
							bind:value={requestFormUrgency}
							class="w-full px-3 py-2 rounded-xl bg-surface border border-slate-200 dark:border-slate-700 text-xs text-on-surface outline-none focus:ring-2 focus:ring-primary font-semibold"
						>
							<option value="NORMAL">NORMAL (Jadwal Reguler)</option>
							<option value="HIGH">HIGH (Mendesak)</option>
							<option value="CRITICAL">CRITICAL (Wajib Segera)</option>
						</select>
					</div>
				</div>

				<div class="grid grid-cols-2 gap-3">
					<div>
						<label class="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">Estimasi Jumlah Peserta *</label>
						<input
							type="number"
							name="estimatedParticipants"
							bind:value={requestFormEstimatedParticipants}
							min="1"
							max="200"
							required
							class="w-full px-3 py-2 rounded-xl bg-surface border border-slate-200 dark:border-slate-700 text-xs text-on-surface outline-none focus:ring-2 focus:ring-primary font-mono font-bold"
						/>
					</div>
					<div>
						<label class="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">Target Tanggal Selesai</label>
						<input
							type="date"
							name="targetCompletionDate"
							bind:value={requestFormTargetDate}
							class="w-full px-3 py-2 rounded-xl bg-surface border border-slate-200 dark:border-slate-700 text-xs text-on-surface outline-none focus:ring-2 focus:ring-primary font-mono"
						/>
					</div>
				</div>

				<div>
					<label class="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">Justifikasi & Alasan Kebutuhan *</label>
					<textarea
						name="justification"
						bind:value={requestFormJustification}
						rows="3"
						placeholder="Jelaskan kendala di lapangan, gap kompetensi bawahan, atau standar kepatuhan yang memerlukan pelatihan ini..."
						required
						class="w-full p-3 rounded-xl bg-surface border border-slate-200 dark:border-slate-700 text-xs text-on-surface outline-none focus:ring-2 focus:ring-primary"
					></textarea>
				</div>

				<div class="flex justify-end gap-2.5 pt-3 border-t border-slate-200 dark:border-slate-800">
					<button
						type="button"
						onclick={() => (isTrainingRequestModalOpen = false)}
						class="px-4 py-2 rounded-xl bg-surface-container text-xs font-bold hover:bg-surface-container-high cursor-pointer"
					>
						Batal
					</button>
					<button
						type="submit"
						disabled={isSubmitting}
						class="px-5 py-2 rounded-xl bg-primary hover:bg-primary/90 text-on-primary text-xs font-bold shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
					>
						<span class="material-symbols-outlined text-sm">send</span>
						<span>{isSubmitting ? 'Mengirim...' : 'Kirim Usulan ke HRD'}</span>
					</button>
				</div>
			</form>
		</div>
	</div>
{/if}
