<script lang="ts">
	import { untrack, tick } from 'svelte';
	import { enhance } from '$app/forms';
	import { fly, fade } from 'svelte/transition';
	import { addToast } from '$lib/stores/notifications';

	interface Props {
		isOpen: boolean;
		employee: any;
		titles?: Array<{ code: string; name: string; active?: string }>;
		divisions?: Array<{ code: string; name: string }>;
		departments?: Array<{ code: string; name: string; divCode?: string }>;
		costSales?: Array<{ code: string; name: string; deptCode?: string; active?: string }>;
		supervisorMappings?: Array<{
			id: number;
			titleAtasan: string;
			ccAtasan?: string | null;
			titleBawahan: string;
			ccBawahan?: string | null;
			status?: string | null;
		}>;
		activePersonnel?: Array<{
			id: number;
			payrollId: string;
			name: string;
			titleCode: string;
			costSalesId?: string;
			costSalesName?: string;
			avatar?: string;
			divId?: string;
			deptId?: string;
		}>;
		locations?: Array<{ code: string; name: string; city?: string }>;
		actionUrl?: string;
		onSaved?: (updated: any) => void;
	}

	let {
		isOpen = $bindable(false),
		employee = null,
		titles = [],
		divisions = [],
		departments = [],
		costSales = [],
		supervisorMappings = [],
		activePersonnel = [],
		locations = [],
		actionUrl = '?/updateEmployee',
		onSaved
	}: Props = $props();

	let isSubmitting = $state(false);
	let errorMessage = $state('');
	let successMessage = $state('');
	let activeTab = $state<'kepegawaian' | 'pribadi' | 'legalitas' | 'hirarki'>('kepegawaian');

	// Local form state
	let rawId = $state<number>(0);
	let payrollId = $state('');
	let name = $state('');
	let email = $state('');
	let phone = $state('');
	let titleCode = $state('');
	let divCode = $state('');
	let deptCode = $state('');
	let costSalesId = $state('');
	let statusKaryawan = $state('PERMANENT');
	let isActive = $state('Y');
	let joinDate = $state('');
	let workLocation = $state('');
	let noKtp = $state('');
	let noNpwp = $state('');
	let birthPlace = $state('');
	let birthDate = $state('');
	let gender = $state('MALE');
	let religion = $state('ISLAM');
	let maritalStatus = $state('TK-0');
	let addressKtp = $state('');
	let cityKtp = $state('');
	let education = $state('S1');
	let major = $state('');

	// State Hirarki Atasan & Bawahan (Composite key: "titleCode::costSalesId" atau "titleCode")
	let selectedAtasanKey = $state('');
	let selectedSubordinateKeys = $state<string[]>([]);
	let newSubordinateToAdd = $state('');

	// State Searchable Dropdown untuk Atasan & Bawahan Langsung
	let atasanDropdownOpen = $state(false);
	let atasanSearchQuery = $state('');
	let atasanDropdownEl = $state<HTMLElement | undefined>(undefined);
	let atasanSearchInputEl = $state<HTMLInputElement | undefined>(undefined);

	let subDropdownOpen = $state(false);
	let subSearchQuery = $state('');
	let subDropdownEl = $state<HTMLElement | undefined>(undefined);
	let subSearchInputEl = $state<HTMLInputElement | undefined>(undefined);

	interface TitleCostSalesOption {
		key: string;
		titleCode: string;
		titleName: string;
		costSalesId: string;
		costSalesName: string;
		count: number;
	}

	function makeHierarchyKey(tCode: string, ccId?: string | null): string {
		const cleanTitle = (tCode || '').trim();
		const cleanCc = (ccId || '').trim();
		if (!cleanTitle) return '';
		return cleanCc ? `${cleanTitle}::${cleanCc}` : cleanTitle;
	}

	function parseHierarchyKey(key: string): { titleCode: string; costSalesId: string | null } {
		const raw = (key || '').trim();
		if (!raw) return { titleCode: '', costSalesId: null };
		const sepIdx = raw.indexOf('::');
		if (sepIdx === -1) {
			return { titleCode: raw, costSalesId: null };
		}
		const tCode = raw.slice(0, sepIdx).trim();
		const cc = raw.slice(sepIdx + 2).trim();
		return { titleCode: tCode, costSalesId: cc || null };
	}

	function resolveCostSalesName(ccId?: string | null): string {
		const clean = (ccId || '').trim();
		if (!clean) return '';
		const found = costSales.find(c => c.code.toUpperCase() === clean.toUpperCase());
		if (found) return found.name;
		const person = activePersonnel.find(
			p => (p.costSalesId || '').toUpperCase() === clean.toUpperCase() && p.costSalesName
		);
		return person?.costSalesName || '';
	}

	function syncHierarchyWithTitle(tCode: string, ccId: string) {
		const cleanTitle = (tCode || '').trim();
		const cleanCc = (ccId || '').trim();
		newSubordinateToAdd = '';
		atasanDropdownOpen = false;
		subDropdownOpen = false;
		atasanSearchQuery = '';
		subSearchQuery = '';

		if (!cleanTitle || supervisorMappings.length === 0) {
			selectedAtasanKey = '';
			selectedSubordinateKeys = [];
			return;
		}

		// 1. Resolve Atasan Langsung (scoped active -> scoped any -> legacy unscoped active -> legacy unscoped any)
		let atasanRel = undefined;
		if (cleanCc) {
			atasanRel =
				supervisorMappings.find(
					m => m.titleBawahan === cleanTitle && (m.ccBawahan || '').trim() === cleanCc && m.status === '1'
				) ||
				supervisorMappings.find(
					m => m.titleBawahan === cleanTitle && (m.ccBawahan || '').trim() === cleanCc
				);
		}
		if (!atasanRel) {
			atasanRel =
				supervisorMappings.find(
					m => m.titleBawahan === cleanTitle && !(m.ccBawahan || '').trim() && m.status === '1'
				) ||
				supervisorMappings.find(
					m => m.titleBawahan === cleanTitle && !(m.ccBawahan || '').trim()
				);
		}
		selectedAtasanKey = atasanRel ? makeHierarchyKey(atasanRel.titleAtasan, atasanRel.ccAtasan) : '';

		// 2. Resolve Bawahan Langsung (scoped active -> scoped any -> legacy unscoped active -> legacy unscoped any)
		let subRels: typeof supervisorMappings = [];
		if (cleanCc) {
			const scopedActive = supervisorMappings.filter(
				m => m.titleAtasan === cleanTitle && (m.ccAtasan || '').trim() === cleanCc && m.status === '1'
			);
			if (scopedActive.length > 0) {
				subRels = scopedActive;
			} else {
				subRels = supervisorMappings.filter(
					m => m.titleAtasan === cleanTitle && (m.ccAtasan || '').trim() === cleanCc
				);
			}
		}
		if (subRels.length === 0) {
			const unscopedActive = supervisorMappings.filter(
				m => m.titleAtasan === cleanTitle && !(m.ccAtasan || '').trim() && m.status === '1'
			);
			if (unscopedActive.length > 0) {
				subRels = unscopedActive;
			} else {
				subRels = supervisorMappings.filter(
					m => m.titleAtasan === cleanTitle && !(m.ccAtasan || '').trim()
				);
			}
		}

		selectedSubordinateKeys = Array.from(
			new Set(subRels.map(m => makeHierarchyKey(m.titleBawahan, m.ccBawahan)).filter(Boolean))
		);
	}

	function loadEmployeeData(emp: any) {
		errorMessage = '';
		successMessage = '';

		const cleanStr = (s: any) => (typeof s === 'string' ? s.trim().toLowerCase() : '');

		const numId = Number(emp.rawId || emp.dbId || String(emp.id || '').replace(/[^0-9]/g, '')) || 0;
		const targetPayrollId = emp.payroll_id || emp.payrollId || emp.id || '';
		const targetName = emp.name || emp.nama_karyawan || '';

		payrollId = targetPayrollId;
		name = targetName;
		email = emp.email || '';
		phone = emp.phone || emp.telp1 || '';

		// Fallback cerdas: cari profil lengkap di activePersonnel jika ada
		const personRecord = activePersonnel.find(p => 
			(numId > 0 && p.id === numId) || 
			(targetPayrollId && p.payrollId === targetPayrollId) ||
			(targetName && cleanStr(p.name) === cleanStr(targetName))
		);
		rawId = numId > 0 ? numId : (personRecord?.id || 0);
		if (personRecord?.payrollId && (!payrollId || payrollId.startsWith('EMP-'))) {
			payrollId = personRecord.payrollId;
		}

		// Temukan title code
		const targetTitleCode = emp.title || emp.title_code || personRecord?.titleCode || '';
		const targetRoleName = cleanStr(emp.job_title || emp.role);
		const matchedTitle = titles.find(t => 
			(targetTitleCode && t.code.toUpperCase() === targetTitleCode.toUpperCase()) ||
			(targetRoleName && cleanStr(t.name) === targetRoleName)
		);
		titleCode = matchedTitle ? matchedTitle.code : targetTitleCode;

		// Temukan div code
		const targetDivCode = emp.div_id || personRecord?.divId || '';
		const targetDivName = cleanStr(emp.directorate || emp.div_name);
		const matchedDiv = divisions.find(d => 
			(targetDivCode && d.code.toUpperCase() === targetDivCode.toUpperCase()) ||
			(targetDivName && (d.code.toUpperCase() === targetDivName.toUpperCase() || cleanStr(d.name) === targetDivName))
		);
		divCode = matchedDiv ? matchedDiv.code : targetDivCode;

		// Temukan dept code
		const targetDeptCode = emp.dept_id || personRecord?.deptId || '';
		const targetDeptName = cleanStr(emp.department?.name || emp.department || emp.dept_name);
		const matchedDept = departments.find(d => 
			(targetDeptCode && d.code.toUpperCase() === targetDeptCode.toUpperCase()) ||
			(targetDeptName && (d.code.toUpperCase() === targetDeptName.toUpperCase() || cleanStr(d.name) === targetDeptName))
		);
		deptCode = matchedDept ? matchedDept.code : targetDeptCode;

		// Temukan cost sales code
		const targetCcCode = emp.cost_sales_id || emp.costSalesId || personRecord?.costSalesId || '';
		const matchedCc = costSales.find(
			c => targetCcCode && c.code.toUpperCase() === String(targetCcCode).trim().toUpperCase()
		);
		costSalesId = matchedCc ? matchedCc.code : String(targetCcCode || '').trim();

		// Normalisasi status kepegawaian
		const rawStatus = (
			emp.status_karyawan || 
			(emp.status && emp.status !== 'Active' && emp.status !== 'Inactive' ? emp.status : '') || 
			'PERMANENT'
		).toUpperCase();
		if (rawStatus.includes('CONTRACT') || rawStatus.includes('KONTRAK')) statusKaryawan = 'CONTRACT';
		else if (rawStatus.includes('PROBATION') || rawStatus.includes('PERCOBAAN')) statusKaryawan = 'PROBATION';
		else if (rawStatus.includes('INTERN') || rawStatus.includes('MAGANG')) statusKaryawan = 'INTERNSHIP';
		else if (rawStatus.includes('MITRA')) statusKaryawan = 'MITRA KERJA';
		else if (rawStatus.includes('BORONGAN')) statusKaryawan = 'BORONGAN';
		else if (rawStatus.includes('HARIAN')) statusKaryawan = 'HARIAN';
		else statusKaryawan = 'PERMANENT';

		isActive = (emp.status === 'Active' || emp.aktif === 'Y' || emp.aktif === '1') ? 'Y' : 'N';
		
		// Format tanggal YYYY-MM-DD
		joinDate = emp.tgl_masuk ? new Date(emp.tgl_masuk).toISOString().slice(0, 10) : (emp.joinDateRaw || '');
		birthDate = emp.tgl_lahir ? new Date(emp.tgl_lahir).toISOString().slice(0, 10) : (emp.birthDateRaw || '');
		
		// Resolusi Lokasi Kerja
		const targetLoc = emp.lokasi || emp.location || '';
		const matchedLoc = locations.find(l => 
			(targetLoc && l.code.toUpperCase() === targetLoc.toUpperCase()) ||
			(targetLoc && cleanStr(l.name) === cleanStr(targetLoc)) ||
			(emp.nama_lokasi && cleanStr(l.name) === cleanStr(emp.nama_lokasi))
		);
		workLocation = matchedLoc ? matchedLoc.code : (targetLoc.startsWith('LOC_') ? targetLoc : (locations[0]?.code || 'LOC_027'));
		noKtp = emp.no_ktp || emp.nik || '';
		noNpwp = emp.no_npwp || emp.npwp || '';
		birthPlace = emp.tempat_lahir || emp.birthPlace || '';

		// Normalisasi jenis kelamin (MALE / FEMALE)
		const rawGender = (emp.jenis_kelamin || emp.gender || 'MALE').toUpperCase();
		gender = (rawGender === 'FEMALE' || rawGender === 'P' || rawGender === 'WANITA' || rawGender === 'PEREMPUAN') ? 'FEMALE' : 'MALE';

		religion = (emp.agama || emp.religion || 'ISLAM').toUpperCase();
		maritalStatus = emp.marital_status || emp.maritalStatus || 'TK-0';
		addressKtp = emp.alamat_ktp || emp.address || '';
		cityKtp = emp.kota_ktp || emp.city || 'Cilegon';
		education = emp.pendidikan_terakhir || emp.education || 'S1';
		major = emp.jurusan || emp.major || '';

		// Inisialisasi Atasan & Bawahan Langsung dari supervisorMappings berbasis (Jabatan, Cost Sales)
		syncHierarchyWithTitle(titleCode, costSalesId);
	}

	// Sinkronisasi data saat employee berubah atau modal dibuka (di-guard agar tidak re-trigger saat user mengedit form)
	let lastLoadedEmployeeKey = $state<string | number | null>(null);

	$effect(() => {
		if (isOpen && employee) {
			const currentKey = `${employee.id || employee.rawId || ''}_${employee.payroll_id || employee.payrollId || ''}`;
			if (currentKey !== lastLoadedEmployeeKey) {
				lastLoadedEmployeeKey = currentKey;
				untrack(() => {
					loadEmployeeData(employee);
				});
			}
		} else if (!isOpen) {
			lastLoadedEmployeeKey = null;
		}
	});

	// Filter departemen berdasarkan divisi yang dipilih jika ada
	let filteredDepartments = $derived(
		divCode
			? departments.filter(d => d.divCode === divCode || d.code === deptCode || (!d.divCode && d.code === 'D_71'))
			: departments
	);

	// Master kombinasi (Jabatan + Cost Sales) dari personel aktif + jabatan aktif kosong
	let titleCostSalesOptions = $derived.by(() => {
		const map = new Map<string, TitleCostSalesOption>();
		const titlesWithPersonnel = new Set<string>();

		for (const p of activePersonnel) {
			const tCode = (p.titleCode || '').trim();
			if (!tCode) continue;
			const ccId = (p.costSalesId || '').trim();
			const key = makeHierarchyKey(tCode, ccId);
			titlesWithPersonnel.add(tCode);

			const existing = map.get(key);
			if (existing) {
				existing.count += 1;
				if (!existing.costSalesName && p.costSalesName) {
					existing.costSalesName = p.costSalesName;
				}
			} else {
				const tObj = titles.find(t => t.code === tCode);
				const ccObj = ccId ? costSales.find(c => c.code.toUpperCase() === ccId.toUpperCase()) : undefined;
				map.set(key, {
					key,
					titleCode: tCode,
					titleName: tObj ? tObj.name : tCode,
					costSalesId: ccId,
					costSalesName: p.costSalesName || ccObj?.name || '',
					count: 1
				});
			}
		}

		for (const t of titles) {
			const isActiveTitle = (t.active || 'Y').toUpperCase() === 'Y';
			if (!isActiveTitle) continue;
			if (titlesWithPersonnel.has(t.code)) continue;
			if (!map.has(t.code)) {
				map.set(t.code, {
					key: t.code,
					titleCode: t.code,
					titleName: t.name,
					costSalesId: '',
					costSalesName: '',
					count: 0
				});
			}
		}

		return Array.from(map.values()).sort((a, b) => {
			const nameCmp = a.titleName.localeCompare(b.titleName, 'id', { sensitivity: 'base' });
			if (nameCmp !== 0) return nameCmp;
			return (a.costSalesName || a.costSalesId).localeCompare(b.costSalesName || b.costSalesId, 'id', {
				sensitivity: 'base'
			});
		});
	});

	let currentEmployeeKey = $derived(makeHierarchyKey(titleCode, costSalesId));
	let currentCostSalesName = $derived(resolveCostSalesName(costSalesId));

	// Resolusi Data Atasan Terpilih
	let parsedAtasan = $derived(parseHierarchyKey(selectedAtasanKey));
	let atasanTitleObj = $derived(titles.find(t => t.code === parsedAtasan.titleCode));
	let atasanCostSalesName = $derived(resolveCostSalesName(parsedAtasan.costSalesId));
	let atasanPersonnel = $derived.by(() => {
		if (!parsedAtasan.titleCode) return [];
		if (parsedAtasan.costSalesId) {
			return activePersonnel.filter(
				p => p.titleCode === parsedAtasan.titleCode && (p.costSalesId || '') === parsedAtasan.costSalesId
			);
		}
		return activePersonnel.filter(p => p.titleCode === parsedAtasan.titleCode);
	});

	let availableAtasanOptions = $derived(
		titleCostSalesOptions.filter(opt => {
			if (currentEmployeeKey && opt.key === currentEmployeeKey) return false;
			if (!costSalesId && titleCode && opt.titleCode === titleCode) return false;
			return true;
		})
	);

	let filteredAtasanOptions = $derived.by(() => {
		const q = atasanSearchQuery.trim().toLowerCase();
		if (!q) return availableAtasanOptions;
		return availableAtasanOptions.filter(opt => {
			const haystack = `${opt.titleName} ${opt.titleCode} ${opt.costSalesName} ${opt.costSalesId}`.toLowerCase();
			return haystack.includes(q);
		});
	});

	let selectedAtasanOption = $derived(
		availableAtasanOptions.find(opt => opt.key === selectedAtasanKey) || null
	);

	let hasSelectedAtasanInOptions = $derived(
		!selectedAtasanKey || selectedAtasanOption !== null
	);

	// Resolusi Data Bawahan Terpilih
	let subordinateListWithPersonnel = $derived(
		selectedSubordinateKeys.map(key => {
			const parsed = parseHierarchyKey(key);
			const tObj = titles.find(t => t.code === parsed.titleCode);
			const ccName = resolveCostSalesName(parsed.costSalesId);
			const persons = parsed.costSalesId
				? activePersonnel.filter(
						p => p.titleCode === parsed.titleCode && (p.costSalesId || '') === parsed.costSalesId
					)
				: activePersonnel.filter(p => p.titleCode === parsed.titleCode);
			return {
				key,
				code: parsed.titleCode,
				name: tObj ? tObj.name : parsed.titleCode,
				costSalesId: parsed.costSalesId,
				costSalesName: ccName,
				personnel: persons
			};
		})
	);

	// Available (title, costSales) pairs to add as subordinates
	let availableSubordinatesToAdd = $derived(
		titleCostSalesOptions.filter(opt => {
			if (currentEmployeeKey && opt.key === currentEmployeeKey) return false;
			if (!costSalesId && titleCode && opt.titleCode === titleCode) return false;
			if (selectedSubordinateKeys.includes(opt.key)) return false;
			return true;
		})
	);

	let filteredAvailableSubordinates = $derived.by(() => {
		const q = subSearchQuery.trim().toLowerCase();
		if (!q) return availableSubordinatesToAdd;
		return availableSubordinatesToAdd.filter(opt => {
			const haystack = `${opt.titleName} ${opt.titleCode} ${opt.costSalesName} ${opt.costSalesId}`.toLowerCase();
			return haystack.includes(q);
		});
	});

	let selectedNewSubordinateOption = $derived(
		availableSubordinatesToAdd.find(opt => opt.key === newSubordinateToAdd) || null
	);

	function closeHierarchyDropdowns() {
		atasanDropdownOpen = false;
		subDropdownOpen = false;
	}

	async function toggleAtasanDropdown() {
		subDropdownOpen = false;
		atasanDropdownOpen = !atasanDropdownOpen;
		if (atasanDropdownOpen) {
			atasanSearchQuery = '';
			await tick();
			atasanSearchInputEl?.focus();
		}
	}

	function selectAtasanOption(key: string) {
		selectedAtasanKey = key;
		atasanDropdownOpen = false;
		atasanSearchQuery = '';
	}

	function handleAtasanSearchKeydown(e: KeyboardEvent) {
		if (e.key === 'Enter') {
			e.preventDefault();
			if (filteredAtasanOptions.length > 0) {
				selectAtasanOption(filteredAtasanOptions[0].key);
			}
		} else if (e.key === 'Escape') {
			e.preventDefault();
			atasanDropdownOpen = false;
		}
	}

	async function toggleSubDropdown() {
		atasanDropdownOpen = false;
		subDropdownOpen = !subDropdownOpen;
		if (subDropdownOpen) {
			subSearchQuery = '';
			await tick();
			subSearchInputEl?.focus();
		}
	}

	function selectSubOption(key: string) {
		newSubordinateToAdd = key;
		subDropdownOpen = false;
		subSearchQuery = '';
	}

	function handleSubSearchKeydown(e: KeyboardEvent) {
		if (e.key === 'Enter') {
			e.preventDefault();
			if (filteredAvailableSubordinates.length > 0) {
				selectSubOption(filteredAvailableSubordinates[0].key);
			}
		} else if (e.key === 'Escape') {
			e.preventDefault();
			subDropdownOpen = false;
		}
	}

	function handleWindowClick(e: MouseEvent) {
		const target = e.target as Node | null;
		if (atasanDropdownOpen && atasanDropdownEl && target && !atasanDropdownEl.contains(target)) {
			atasanDropdownOpen = false;
		}
		if (subDropdownOpen && subDropdownEl && target && !subDropdownEl.contains(target)) {
			subDropdownOpen = false;
		}
	}

	function handleWindowKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape' && (atasanDropdownOpen || subDropdownOpen)) {
			e.stopPropagation();
			closeHierarchyDropdowns();
		}
	}

	function addSubordinateTitle() {
		if (!newSubordinateToAdd) return;
		if (!selectedSubordinateKeys.includes(newSubordinateToAdd)) {
			selectedSubordinateKeys = [...selectedSubordinateKeys, newSubordinateToAdd];
		}
		newSubordinateToAdd = '';
		subDropdownOpen = false;
		subSearchQuery = '';
	}

	function removeSubordinateTitle(keyToRemove: string) {
		selectedSubordinateKeys = selectedSubordinateKeys.filter(k => k !== keyToRemove);
	}

	function closeModal() {
		if (isSubmitting) return;
		closeHierarchyDropdowns();
		isOpen = false;
	}
</script>

<svelte:window onclick={handleWindowClick} onkeydown={handleWindowKeydown} />

{#if isOpen}
	<div class="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 md:p-6 overflow-hidden">
		<!-- Backdrop -->
		<button
			type="button"
			aria-label="Tutup Modal"
			class="fixed inset-0 bg-slate-950/60 backdrop-blur-xs transition-opacity w-full h-full border-none cursor-default"
			onclick={closeModal}
			transition:fade={{ duration: 150 }}
		></button>

		<!-- Modal Container -->
		<div
			class="relative w-full max-w-[96vw] sm:max-w-2xl lg:max-w-4xl max-h-[92dvh] bg-surface-container-lowest border border-slate-200 dark:border-slate-800 rounded-2xl sm:rounded-3xl shadow-2xl overflow-hidden flex flex-col z-10"
			transition:fly={{ y: 20, duration: 200 }}
		>
			<!-- Header -->
			<div class="shrink-0 px-4 py-3 sm:px-6 sm:py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 bg-surface-container-lowest">
				<div class="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
					<div class="w-9 h-9 sm:w-11 sm:h-11 rounded-xl sm:rounded-2xl bg-primary/10 text-primary flex items-center justify-center font-black text-sm sm:text-base border border-primary/20 shrink-0">
						{name ? name.charAt(0).toUpperCase() : 'E'}
					</div>
					<div class="min-w-0 flex-1">
						<div class="flex items-center flex-wrap gap-1.5 sm:gap-2">
							<h2 class="text-sm sm:text-lg font-black text-on-surface leading-tight">Edit Data Karyawan</h2>
							<span class="px-2 py-0.5 rounded-md text-[10px] sm:text-[11px] font-mono font-bold bg-slate-100 dark:bg-slate-800 text-on-surface-variant border border-slate-200 dark:border-slate-700 shrink-0">
								{payrollId || 'EMP'}
							</span>
						</div>
						<p class="text-xs text-on-surface-variant mt-0.5 font-medium truncate">{name || 'Nama Karyawan'}</p>
					</div>
				</div>
				<button
					type="button"
					onclick={closeModal}
					class="w-8 h-8 sm:w-9 sm:h-9 rounded-xl flex items-center justify-center text-on-surface-variant hover:bg-surface-container hover:text-on-surface transition-colors cursor-pointer shrink-0"
					title="Tutup"
				>
					<span class="material-symbols-outlined text-lg">close</span>
				</button>
			</div>

			<!-- Tabs Switcher (4 Tabs) -->
			<div class="shrink-0 px-4 sm:px-6 pt-2.5 pb-2 border-b border-slate-200/80 dark:border-slate-800/80 bg-surface-container-low flex items-center gap-1.5 sm:gap-2 overflow-x-auto">
				<button
					type="button"
					onclick={() => { activeTab = 'kepegawaian'; closeHierarchyDropdowns(); }}
					class="px-2.5 py-1.5 sm:px-3.5 rounded-xl text-[11px] sm:text-xs font-bold flex items-center gap-1.5 sm:gap-2 transition-all cursor-pointer whitespace-nowrap shrink-0 {activeTab === 'kepegawaian' ? 'bg-primary text-on-primary shadow-xs' : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container'}"
				>
					<span class="material-symbols-outlined text-sm">badge</span>
					<span>Kepegawaian & Jabatan</span>
				</button>
				<button
					type="button"
					onclick={() => { activeTab = 'pribadi'; closeHierarchyDropdowns(); }}
					class="px-2.5 py-1.5 sm:px-3.5 rounded-xl text-[11px] sm:text-xs font-bold flex items-center gap-1.5 sm:gap-2 transition-all cursor-pointer whitespace-nowrap shrink-0 {activeTab === 'pribadi' ? 'bg-primary text-on-primary shadow-xs' : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container'}"
				>
					<span class="material-symbols-outlined text-sm">person</span>
					<span>Pribadi & Kontak</span>
				</button>
				<button
					type="button"
					onclick={() => { activeTab = 'legalitas'; closeHierarchyDropdowns(); }}
					class="px-2.5 py-1.5 sm:px-3.5 rounded-xl text-[11px] sm:text-xs font-bold flex items-center gap-1.5 sm:gap-2 transition-all cursor-pointer whitespace-nowrap shrink-0 {activeTab === 'legalitas' ? 'bg-primary text-on-primary shadow-xs' : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container'}"
				>
					<span class="material-symbols-outlined text-sm">description</span>
					<span>Legalitas & Alamat</span>
				</button>
				<button
					type="button"
					onclick={() => activeTab = 'hirarki'}
					class="px-2.5 py-1.5 sm:px-3.5 rounded-xl text-[11px] sm:text-xs font-bold flex items-center gap-1.5 sm:gap-2 transition-all cursor-pointer whitespace-nowrap shrink-0 {activeTab === 'hirarki' ? 'bg-indigo-600 text-white shadow-xs' : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container'}"
				>
					<span class="material-symbols-outlined text-sm">account_tree</span>
					<span>Struktur & Hirarki</span>
					{#if selectedAtasanKey || selectedSubordinateKeys.length > 0}
						<span class="w-1.5 h-1.5 rounded-full bg-emerald-400"></span>
					{/if}
				</button>
			</div>

			<!-- In-Modal Alert Banner -->
			{#if errorMessage}
				<div class="shrink-0 mx-4 sm:mx-6 mt-3 sm:mt-4 p-3 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs font-bold flex items-center gap-2.5 animate-in fade-in duration-150">
					<span class="material-symbols-outlined text-lg shrink-0">error</span>
					<span class="flex-1 min-w-0 break-words">{errorMessage}</span>
				</div>
			{/if}
			{#if successMessage}
				<div class="shrink-0 mx-4 sm:mx-6 mt-3 sm:mt-4 p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs font-bold flex items-center gap-2.5 animate-in fade-in duration-150">
					<span class="material-symbols-outlined text-lg shrink-0">check_circle</span>
					<span class="flex-1 min-w-0 break-words">{successMessage}</span>
				</div>
			{/if}

			<!-- Form Content (Scrollable) -->
			<form
				method="POST"
				action={actionUrl}
				id="edit-employee-form"
				use:enhance={({ cancel }) => {
					if (!name || !name.trim()) {
						activeTab = 'kepegawaian';
						errorMessage = 'Nama Lengkap Karyawan wajib diisi.';
						cancel();
						return;
					}
					isSubmitting = true;
					errorMessage = '';
					successMessage = '';
					return async ({ result, update }) => {
						isSubmitting = false;
						if (result.type === 'success') {
							const msg = (result.data as any)?.message || 'Data karyawan dan struktur hirarki berhasil diperbarui.';
							successMessage = msg;
							addToast({
								title: 'Berhasil',
								message: msg,
								type: 'SUCCESS'
							});
							if (onSaved) onSaved(result.data);
							await update();
							setTimeout(() => {
								if (isOpen) isOpen = false;
							}, 600);
						} else if (result.type === 'failure') {
							const msg = (result.data as any)?.message || 'Gagal memperbarui data karyawan.';
							errorMessage = msg;
							addToast({
								title: 'Gagal Memperbarui',
								message: msg,
								type: 'CRITICAL'
							});
						} else if (result.type === 'error') {
							const msg = (result.error as any)?.message || 'Terjadi kesalahan sistem saat menghubungi server database.';
							errorMessage = msg;
							addToast({
								title: 'Kesalahan Sistem',
								message: msg,
								type: 'CRITICAL'
							});
						} else {
							await update();
						}
					};
				}}
				class="p-4 sm:p-6 pb-8 overflow-y-auto overflow-x-hidden flex-1 space-y-5 sm:space-y-6 min-w-0"
			>
				<input type="hidden" name="id" value={rawId} />
				<input type="hidden" name="title_atasan" value={parsedAtasan.titleCode} />
				<input type="hidden" name="cc_atasan" value={parsedAtasan.costSalesId || ''} />
				<input type="hidden" name="subordinate_titles" value={JSON.stringify(selectedSubordinateKeys.map(parseHierarchyKey))} />

				<!-- TAB 1: KEPEGAWAIAN -->
				<div class="space-y-4 animate-in fade-in duration-150 min-w-0" class:hidden={activeTab !== 'kepegawaian'}>
					<div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5 sm:gap-4">
							<div class="space-y-1.5 min-w-0">
								<label for="emp-payroll-id" class="text-xs font-bold text-on-surface">Payroll ID / NIK Perusahaan</label>
								<input
									id="emp-payroll-id"
									type="text"
									name="payrollId"
									value={payrollId}
									readonly
									class="w-full min-w-0 px-3.5 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs font-mono font-bold text-slate-500 cursor-not-allowed"
								/>
								<p class="text-[10px] text-slate-400">NIK utama tidak dapat diubah sembarangan untuk integritas payroll.</p>
							</div>

							<div class="space-y-1.5 min-w-0">
								<label for="emp-name" class="text-xs font-bold text-on-surface">Nama Lengkap Karyawan *</label>
								<input
									id="emp-name"
									type="text"
									name="nama_karyawan"
									bind:value={name}
									placeholder="Contoh: Budi Santoso"
									class="w-full min-w-0 px-3.5 py-2.5 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-bold text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40"
								/>
							</div>

							<div class="space-y-1.5 min-w-0">
								<label for="emp-title" class="text-xs font-bold text-on-surface">Jabatan / Posisi *</label>
								<select
									id="emp-title"
									name="title"
									bind:value={titleCode}
									onchange={() => syncHierarchyWithTitle(titleCode, costSalesId)}
									class="w-full min-w-0 max-w-full px-3.5 py-2.5 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-bold text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40 cursor-pointer"
								>
									<option value="">-- Pilih Jabatan --</option>
									{#each titles as t}
										{#if (t.active || 'Y').toUpperCase() === 'Y' || t.code === titleCode}
											<option value={t.code}>
												{t.name} ({t.code}){(t.active || 'Y').toUpperCase() === 'N' ? ' [Nonaktif]' : ''}
											</option>
										{/if}
									{/each}
								</select>
							</div>

							<div class="space-y-1.5 min-w-0">
								<label for="emp-cost-sales" class="text-xs font-bold text-on-surface">Cost Sales / Unit Proyek</label>
								<select
									id="emp-cost-sales"
									name="cost_sales_id"
									bind:value={costSalesId}
									onchange={() => syncHierarchyWithTitle(titleCode, costSalesId)}
									class="w-full min-w-0 max-w-full px-3.5 py-2.5 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-bold text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40 cursor-pointer"
								>
									<option value="">-- Pilih Cost Sales --</option>
									{#if costSalesId && !costSales.some(cs => cs.code === costSalesId)}
										<option value={costSalesId}>{costSalesId}</option>
									{/if}
									{#each costSales as cs}
										{#if (cs.active || 'Y').toUpperCase() === 'Y' || cs.code === costSalesId}
											<option value={cs.code}>
												{cs.name} ({cs.code}){(cs.active || 'Y').toUpperCase() === 'N' ? ' [Nonaktif]' : ''}
											</option>
										{/if}
									{/each}
								</select>
							</div>

							<div class="space-y-1.5 min-w-0">
								<label for="emp-div" class="text-xs font-bold text-on-surface">Direktorat / Divisi *</label>
								<select
									id="emp-div"
									name="div_id"
									bind:value={divCode}
									class="w-full min-w-0 max-w-full px-3.5 py-2.5 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-bold text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40 cursor-pointer"
								>
									<option value="">-- Pilih Divisi --</option>
									{#each divisions as d}
										<option value={d.code}>{d.name}</option>
									{/each}
								</select>
							</div>

							<div class="space-y-1.5 min-w-0">
								<label for="emp-dept" class="text-xs font-bold text-on-surface">Departemen</label>
								<select
									id="emp-dept"
									name="dept_id"
									bind:value={deptCode}
									class="w-full min-w-0 max-w-full px-3.5 py-2.5 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-bold text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40 cursor-pointer"
								>
									<option value="">-- Pilih Departemen --</option>
									{#each filteredDepartments as d}
										<option value={d.code}>{d.name}</option>
									{/each}
								</select>
							</div>

							<div class="space-y-1.5 min-w-0">
								<label for="emp-status-karyawan" class="text-xs font-bold text-on-surface">Status Kepegawaian</label>
								<select
									id="emp-status-karyawan"
									name="status"
									bind:value={statusKaryawan}
									class="w-full min-w-0 max-w-full px-3.5 py-2.5 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-bold text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40 cursor-pointer"
								>
									<option value="PERMANENT">Karyawan Tetap (PERMANENT / PKWTT)</option>
									<option value="CONTRACT">Karyawan Kontrak (CONTRACT / PKWT)</option>
									<option value="PROBATION">Masa Percobaan (PROBATION)</option>
									<option value="INTERNSHIP">Magang / Prakerin (INTERNSHIP)</option>
									<option value="MITRA KERJA">Mitra Kerja Operasional</option>
									<option value="BORONGAN">Tenaga Borongan</option>
									<option value="HARIAN">Harian Lepas</option>
								</select>
							</div>

							<div class="space-y-1.5 min-w-0">
								<label for="emp-aktif" class="text-xs font-bold text-on-surface">Status Aktif Bekerja</label>
								<select
									id="emp-aktif"
									name="aktif"
									bind:value={isActive}
									class="w-full min-w-0 max-w-full px-3.5 py-2.5 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-bold text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40 cursor-pointer"
								>
									<option value="Y">🟢 Aktif Bekerja (Y)</option>
									<option value="N">🔴 Non-Aktif / Resigned (N)</option>
								</select>
							</div>

							<div class="space-y-1.5 min-w-0">
								<label for="emp-tgl-masuk" class="text-xs font-bold text-on-surface">Tanggal Bergabung (Join Date)</label>
								<input
									id="emp-tgl-masuk"
									type="date"
									name="tgl_masuk"
									bind:value={joinDate}
									class="w-full min-w-0 px-3.5 py-2.5 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-bold text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40"
								/>
							</div>

							<div class="space-y-1.5 sm:col-span-2 min-w-0">
								<label for="emp-lokasi" class="text-xs font-bold text-on-surface">Lokasi Penempatan Kerja</label>
								<select
									id="emp-lokasi"
									name="lokasi"
									bind:value={workLocation}
									class="w-full min-w-0 max-w-full px-3.5 py-2.5 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-bold text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40 cursor-pointer"
								>
									<option value="">-- Pilih Lokasi Kerja --</option>
									{#each locations as loc}
										<option value={loc.code}>{loc.name}{loc.city ? ` (${loc.city})` : ''} - {loc.code}</option>
									{/each}
								</select>
							</div>
						</div>
					</div>

				<!-- TAB 2: PRIBADI & KONTAK -->
				<div class="space-y-4 animate-in fade-in duration-150 min-w-0" class:hidden={activeTab !== 'pribadi'}>
					<div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5 sm:gap-4">
							<div class="space-y-1.5 min-w-0">
								<label for="emp-email" class="text-xs font-bold text-on-surface">Email Perusahaan / Pribadi</label>
								<input
									id="emp-email"
									type="email"
									name="email"
									bind:value={email}
									placeholder="nama@bcs-logistics.co.id"
									class="w-full min-w-0 px-3.5 py-2.5 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-medium text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40"
								/>
							</div>

							<div class="space-y-1.5 min-w-0">
								<label for="emp-phone" class="text-xs font-bold text-on-surface">Nomor Telepon / WhatsApp</label>
								<input
									id="emp-phone"
									type="tel"
									name="telp1"
									bind:value={phone}
									placeholder="Contoh: 08123456789"
									class="w-full min-w-0 px-3.5 py-2.5 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-medium text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40"
								/>
							</div>

							<div class="space-y-1.5 min-w-0">
								<label for="emp-birth-place" class="text-xs font-bold text-on-surface">Tempat Lahir</label>
								<input
									id="emp-birth-place"
									type="text"
									name="tempat_lahir"
									bind:value={birthPlace}
									placeholder="Contoh: Cilegon / Serang / Jakarta"
									class="w-full min-w-0 px-3.5 py-2.5 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-medium text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40"
								/>
							</div>

							<div class="space-y-1.5 min-w-0">
								<label for="emp-birth-date" class="text-xs font-bold text-on-surface">Tanggal Lahir</label>
								<input
									id="emp-birth-date"
									type="date"
									name="tgl_lahir"
									bind:value={birthDate}
									class="w-full min-w-0 px-3.5 py-2.5 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-medium text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40"
								/>
							</div>

							<div class="space-y-1.5 min-w-0">
								<label for="emp-gender" class="text-xs font-bold text-on-surface">Jenis Kelamin</label>
								<select
									id="emp-gender"
									name="jenis_kelamin"
									bind:value={gender}
									class="w-full min-w-0 max-w-full px-3.5 py-2.5 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-medium text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40 cursor-pointer"
								>
									<option value="MALE">Laki-laki (MALE)</option>
									<option value="FEMALE">Perempuan (FEMALE)</option>
								</select>
							</div>

							<div class="space-y-1.5 min-w-0">
								<label for="emp-religion" class="text-xs font-bold text-on-surface">Agama</label>
								<select
									id="emp-religion"
									name="agama"
									bind:value={religion}
									class="w-full min-w-0 max-w-full px-3.5 py-2.5 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-medium text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40 cursor-pointer"
								>
									<option value="ISLAM">Islam</option>
									<option value="KRISTEN">Kristen Protestan</option>
									<option value="KATOLIK">Katolik</option>
									<option value="HINDU">Hindu</option>
									<option value="BUDDHA">Buddha</option>
									<option value="KONGHUCU">Konghucu</option>
								</select>
							</div>

							<div class="space-y-1.5 sm:col-span-2 min-w-0">
								<label for="emp-marital" class="text-xs font-bold text-on-surface">Status Pernikahan / PTKP</label>
								<select
									id="emp-marital"
									name="marital_status"
									bind:value={maritalStatus}
									class="w-full min-w-0 max-w-full px-3.5 py-2.5 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-medium text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40 cursor-pointer"
								>
									<option value="TK-0">TK/0 - Tidak Kawin (Tanpa Tanggungan)</option>
									<option value="TK-1">TK/1 - Tidak Kawin (1 Tanggungan)</option>
									<option value="TK-2">TK/2 - Tidak Kawin (2 Tanggungan)</option>
									<option value="TK-3">TK/3 - Tidak Kawin (3 Tanggungan)</option>
									<option value="K-0">K/0 - Kawin (Tanpa Tanggungan)</option>
									<option value="K-1">K/1 - Kawin (1 Tanggungan)</option>
									<option value="K-2">K/2 - Kawin (2 Tanggungan)</option>
									<option value="K-3">K/3 - Kawin (3 Tanggungan)</option>
								</select>
							</div>
						</div>
					</div>

				<!-- TAB 3: LEGALITAS & ALAMAT -->
				<div class="space-y-4 animate-in fade-in duration-150 min-w-0" class:hidden={activeTab !== 'legalitas'}>
					<div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5 sm:gap-4">
							<div class="space-y-1.5 min-w-0">
								<label for="emp-no-ktp" class="text-xs font-bold text-on-surface">Nomor Induk Kependudukan (NIK KTP)</label>
								<input
									id="emp-no-ktp"
									type="text"
									name="no_ktp"
									bind:value={noKtp}
									placeholder="16 Digit Nomor KTP"
									maxlength="20"
									class="w-full min-w-0 px-3.5 py-2.5 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-mono font-medium text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40"
								/>
							</div>

							<div class="space-y-1.5 min-w-0">
								<label for="emp-no-npwp" class="text-xs font-bold text-on-surface">Nomor Pokok Wajib Pajak (NPWP)</label>
								<input
									id="emp-no-npwp"
									type="text"
									name="no_npwp"
									bind:value={noNpwp}
									placeholder="Nomor NPWP"
									class="w-full min-w-0 px-3.5 py-2.5 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-mono font-medium text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40"
								/>
							</div>

							<div class="space-y-1.5 min-w-0">
								<label for="emp-education" class="text-xs font-bold text-on-surface">Pendidikan Terakhir</label>
								<select
									id="emp-education"
									name="pendidikan_terakhir"
									bind:value={education}
									class="w-full min-w-0 max-w-full px-3.5 py-2.5 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-medium text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40 cursor-pointer"
								>
									<option value="SMA">SMA / SMK / Sederajat</option>
									<option value="D3">Diploma 3 (D3)</option>
									<option value="D4">Diploma 4 (D4)</option>
									<option value="S1">Sarjana (S1)</option>
									<option value="S2">Magister (S2)</option>
									<option value="S3">Doktor (S3)</option>
								</select>
							</div>

							<div class="space-y-1.5 min-w-0">
								<label for="emp-major" class="text-xs font-bold text-on-surface">Jurusan / Program Studi</label>
								<input
									id="emp-major"
									type="text"
									name="jurusan"
									bind:value={major}
									placeholder="Contoh: Teknik Informatika / Manajemen Logistik"
									class="w-full min-w-0 px-3.5 py-2.5 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-medium text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40"
								/>
							</div>

							<div class="space-y-1.5 sm:col-span-2 min-w-0">
								<label for="emp-address-ktp" class="text-xs font-bold text-on-surface">Alamat Lengkap Sesuai KTP</label>
								<textarea
									id="emp-address-ktp"
									name="alamat_ktp"
									bind:value={addressKtp}
									rows="2"
									placeholder="Jalan, RT/RW, Kelurahan, Kecamatan"
									class="w-full min-w-0 px-3.5 py-2.5 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-medium text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40 resize-none"
								></textarea>
							</div>

							<div class="space-y-1.5 sm:col-span-2 min-w-0">
								<label for="emp-city-ktp" class="text-xs font-bold text-on-surface">Kota / Kabupaten KTP</label>
								<input
									id="emp-city-ktp"
									type="text"
									name="kota_ktp"
									bind:value={cityKtp}
									placeholder="Contoh: Cilegon"
									class="w-full min-w-0 px-3.5 py-2.5 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-medium text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40"
								/>
							</div>
						</div>
					</div>

				<!-- TAB 4: STRUKTUR & HIRARKI ORGANISASI (DIAGRAM POHON 3-LEVEL) -->
				<div class="space-y-5 sm:space-y-6 animate-in fade-in duration-150 min-w-0" class:hidden={activeTab !== 'hirarki'}>
					<!-- Konfigurasi Atasan & Bawahan Form Box -->
						<div class="p-3.5 sm:p-5 rounded-2xl bg-surface border border-slate-200 dark:border-slate-800 space-y-4 min-w-0">
							<div class="flex flex-wrap items-center justify-between gap-2">
								<div class="flex items-center gap-2 min-w-0">
									<span class="material-symbols-outlined text-primary text-xl shrink-0">tune</span>
									<h3 class="text-xs font-black uppercase tracking-wider text-on-surface">Pengaturan Relasi Hirarki</h3>
								</div>
								<span class="text-[11px] text-on-surface-variant font-mono">Tersimpan ke master.m_atasan</span>
							</div>

							<div class="grid grid-cols-1 md:grid-cols-2 gap-4">
								<!-- Pilih Atasan Langsung (Searchable Dropdown) -->
								<div class="space-y-1.5 min-w-0">
									<label for="select-atasan-title" class="text-xs font-bold text-on-surface flex items-center gap-1.5">
										<span class="material-symbols-outlined text-sm text-blue-500 shrink-0">supervisor_account</span>
										<span>Pilih Jabatan Atasan Langsung</span>
									</label>
									<div class="relative w-full min-w-0 {atasanDropdownOpen ? 'z-40' : 'z-10'}" bind:this={atasanDropdownEl}>
										<div class="flex items-center w-full min-w-0 rounded-xl bg-surface-container border transition-all {atasanDropdownOpen ? 'border-primary ring-2 ring-primary/30' : 'border-slate-300 dark:border-slate-700'}">
											<button
												id="select-atasan-title"
												type="button"
												aria-haspopup="listbox"
												aria-expanded={atasanDropdownOpen}
												onclick={toggleAtasanDropdown}
												class="flex-1 min-w-0 px-3 py-2.5 text-left flex items-center justify-between gap-2 text-xs cursor-pointer focus:outline-none"
											>
												<div class="min-w-0 flex-1 flex items-center gap-1.5 flex-wrap">
													{#if selectedAtasanKey}
														{#if selectedAtasanOption}
															<span class="font-bold text-on-surface truncate max-w-full">
																{selectedAtasanOption.titleName}
															</span>
															{#if selectedAtasanOption.costSalesId}
																<span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border border-indigo-500/20 truncate max-w-full">
																	{selectedAtasanOption.costSalesId}{selectedAtasanOption.costSalesName ? ` · ${selectedAtasanOption.costSalesName}` : ''}
																</span>
															{/if}
															<span class="text-[10px] font-semibold text-on-surface-variant shrink-0">
																({selectedAtasanOption.count} org)
															</span>
														{:else}
															<span class="font-bold text-on-surface truncate max-w-full">
																{atasanTitleObj?.name || parsedAtasan.titleCode}
															</span>
															<span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20 truncate max-w-full">
																{parsedAtasan.costSalesId ? `${parsedAtasan.costSalesId}${atasanCostSalesName ? ` · ${atasanCostSalesName}` : ''}` : 'Semua Cost Sales (Legacy)'}
															</span>
														{/if}
													{:else}
														<span class="text-on-surface-variant font-medium truncate">
															Belum Ada Atasan (Level Tertinggi)
														</span>
													{/if}
												</div>
												<span class="material-symbols-outlined text-[18px] text-on-surface-variant shrink-0 transition-transform {atasanDropdownOpen ? 'rotate-180' : ''}">
													expand_more
												</span>
											</button>
											{#if selectedAtasanKey}
												<button
													type="button"
													onclick={(e) => { e.stopPropagation(); selectAtasanOption(''); }}
													aria-label="Hapus pilihan atasan"
													title="Lepas atasan"
													class="pr-2.5 pl-1 py-2 text-on-surface-variant hover:text-rose-500 transition-colors cursor-pointer shrink-0 flex items-center"
												>
													<span class="material-symbols-outlined text-[16px]">close</span>
												</button>
											{/if}
										</div>

										{#if atasanDropdownOpen}
											<div
												role="listbox"
												aria-label="Daftar Jabatan Atasan Langsung"
												class="absolute left-0 right-0 top-full mt-1.5 z-50 w-full rounded-2xl bg-surface-container-highest dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden flex flex-col"
											>
												<div class="p-2 border-b border-slate-200/70 dark:border-slate-800 bg-surface-container-low dark:bg-slate-800/80">
													<div class="flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-surface dark:bg-slate-900 focus-within:ring-2 focus-within:ring-primary/30 transition-all">
														<span class="material-symbols-outlined text-[16px] text-on-surface-variant shrink-0">search</span>
														<input
															type="text"
															bind:this={atasanSearchInputEl}
															bind:value={atasanSearchQuery}
															onkeydown={handleAtasanSearchKeydown}
															placeholder="Cari jabatan, kode, atau Cost Sales..."
															class="w-full min-w-0 bg-transparent border-0 outline-none text-xs text-on-surface placeholder:text-on-surface-variant/60 focus:ring-0"
														/>
														{#if atasanSearchQuery}
															<button
																type="button"
																onclick={(e) => { e.stopPropagation(); atasanSearchQuery = ''; atasanSearchInputEl?.focus(); }}
																aria-label="Bersihkan pencarian atasan"
																class="text-on-surface-variant hover:text-on-surface cursor-pointer shrink-0 flex items-center"
															>
																<span class="material-symbols-outlined text-[15px]">close</span>
															</button>
														{/if}
													</div>
													<div class="mt-1 px-1 flex items-center justify-between text-[10px] text-on-surface-variant">
														<span>{filteredAtasanOptions.length} opsi tersedia</span>
														<span class="hidden sm:inline opacity-75">Enter untuk pilih</span>
													</div>
												</div>

												<div class="max-h-60 overflow-y-auto p-1.5 space-y-1">
													{#if !atasanSearchQuery.trim()}
														<button
															type="button"
															role="option"
															aria-selected={!selectedAtasanKey}
															onclick={() => selectAtasanOption('')}
															class="w-full text-left px-2.5 py-2 rounded-xl transition-colors cursor-pointer flex items-center gap-2 text-xs {!selectedAtasanKey ? 'bg-primary/10 text-primary font-bold' : 'text-on-surface-variant hover:bg-surface-container dark:hover:bg-slate-800'}"
														>
															<span class="material-symbols-outlined text-[15px] shrink-0">domain</span>
															<span class="truncate">Belum Ada Atasan (Level Tertinggi)</span>
														</button>
													{/if}

													{#if selectedAtasanKey && !hasSelectedAtasanInOptions && !atasanSearchQuery.trim()}
														<button
															type="button"
															role="option"
															aria-selected={true}
															onclick={() => selectAtasanOption(selectedAtasanKey)}
															class="w-full text-left px-2.5 py-2 rounded-xl transition-colors cursor-pointer flex flex-col gap-1 bg-blue-500/15 text-blue-700 dark:text-blue-300 ring-1 ring-blue-500/30"
														>
															<span class="text-xs font-bold truncate">{atasanTitleObj?.name || parsedAtasan.titleCode}</span>
															<div class="flex items-center flex-wrap gap-1.5 text-[10px]">
																<span class="font-mono opacity-80">{parsedAtasan.titleCode}</span>
																<span class="px-1.5 py-0.5 rounded font-bold bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/20">
																	{parsedAtasan.costSalesId ? `${parsedAtasan.costSalesId}${atasanCostSalesName ? ` · ${atasanCostSalesName}` : ''}` : 'Semua Cost Sales (Legacy)'}
																</span>
															</div>
														</button>
													{/if}

													{#if filteredAtasanOptions.length === 0}
														<div class="px-3 py-5 text-center text-xs text-on-surface-variant">
															<span class="material-symbols-outlined text-lg block mb-1 opacity-50">search_off</span>
															<span>Tidak ada jabatan / Cost Sales yang cocok</span>
														</div>
													{:else}
														{#each filteredAtasanOptions as opt (opt.key)}
															{@const isSelected = selectedAtasanKey === opt.key}
															<button
																type="button"
																role="option"
																aria-selected={isSelected}
																onclick={() => selectAtasanOption(opt.key)}
																class="w-full text-left px-2.5 py-2 rounded-xl transition-colors cursor-pointer flex flex-col gap-1 {isSelected ? 'bg-blue-500/15 text-blue-700 dark:text-blue-300 ring-1 ring-blue-500/30' : 'hover:bg-surface-container dark:hover:bg-slate-800 text-on-surface'}"
															>
																<div class="flex items-center justify-between gap-2 min-w-0">
																	<span class="text-xs font-bold truncate">{opt.titleName}</span>
																	<span class="px-1.5 py-0.5 rounded-md text-[10px] font-bold shrink-0 {opt.count > 0 ? 'bg-blue-500/10 text-blue-700 dark:text-blue-300' : 'bg-slate-200/70 dark:bg-slate-800 text-on-surface-variant'}">
																		{opt.count} org
																	</span>
																</div>
																<div class="flex items-center flex-wrap gap-1.5 text-[10px] min-w-0">
																	<span class="font-mono text-on-surface-variant">{opt.titleCode}</span>
																	{#if opt.costSalesId}
																		<span class="px-1.5 py-0.5 rounded font-bold bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border border-indigo-500/20 truncate max-w-full">
																			{opt.costSalesId}{opt.costSalesName ? ` · ${opt.costSalesName}` : ''}
																		</span>
																	{:else}
																		<span class="px-1.5 py-0.5 rounded font-medium bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20">
																			Belum ada Cost Sales
																		</span>
																	{/if}
																</div>
															</button>
														{/each}
													{/if}
												</div>
											</div>
										{/if}
									</div>
									<p class="text-[10px] text-slate-400 leading-tight">
										Atasan ini menjadi approver resmi untuk asesmen kinerja Kirkpatrick L3/L4, cuti, dan persetujuan kerja.
									</p>
								</div>

								<!-- Tambah Jabatan Bawahan (Searchable Dropdown) -->
								<div class="space-y-1.5 min-w-0">
									<label for="select-sub-to-add" class="text-xs font-bold text-on-surface flex items-center gap-1.5">
										<span class="material-symbols-outlined text-sm text-emerald-500 shrink-0">group_add</span>
										<span>Tambah Jabatan Bawahan Langsung</span>
									</label>
									<div class="flex flex-col sm:flex-row gap-2 min-w-0">
										<div class="relative flex-1 min-w-0 {subDropdownOpen ? 'z-40' : 'z-10'}" bind:this={subDropdownEl}>
											<div class="flex items-center w-full min-w-0 rounded-xl bg-surface-container border transition-all {subDropdownOpen ? 'border-emerald-500 ring-2 ring-emerald-500/30' : 'border-slate-300 dark:border-slate-700'}">
												<button
													id="select-sub-to-add"
													type="button"
													aria-haspopup="listbox"
													aria-expanded={subDropdownOpen}
													onclick={toggleSubDropdown}
													class="flex-1 min-w-0 px-3 py-2.5 text-left flex items-center justify-between gap-2 text-xs cursor-pointer focus:outline-none"
												>
													<div class="min-w-0 flex-1 flex items-center gap-1.5 flex-wrap">
														{#if selectedNewSubordinateOption}
															<span class="font-bold text-on-surface truncate max-w-full">
																{selectedNewSubordinateOption.titleName}
															</span>
															{#if selectedNewSubordinateOption.costSalesId}
																<span class="px-1.5 py-0.5 rounded text-[10px] font-bold bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border border-indigo-500/20 truncate max-w-full">
																	{selectedNewSubordinateOption.costSalesId}{selectedNewSubordinateOption.costSalesName ? ` · ${selectedNewSubordinateOption.costSalesName}` : ''}
																</span>
															{/if}
															<span class="text-[10px] font-semibold text-on-surface-variant shrink-0">
																({selectedNewSubordinateOption.count} org)
															</span>
														{:else}
															<span class="text-on-surface-variant font-medium truncate">
																Pilih & cari Jabatan / Cost Sales...
															</span>
														{/if}
													</div>
													<span class="material-symbols-outlined text-[18px] text-on-surface-variant shrink-0 transition-transform {subDropdownOpen ? 'rotate-180' : ''}">
														expand_more
													</span>
												</button>
												{#if newSubordinateToAdd}
													<button
														type="button"
														onclick={(e) => { e.stopPropagation(); newSubordinateToAdd = ''; }}
														aria-label="Hapus pilihan bawahan"
														title="Hapus pilihan"
														class="pr-2.5 pl-1 py-2 text-on-surface-variant hover:text-rose-500 transition-colors cursor-pointer shrink-0 flex items-center"
													>
														<span class="material-symbols-outlined text-[16px]">close</span>
													</button>
												{/if}
											</div>

											{#if subDropdownOpen}
												<div
													role="listbox"
													aria-label="Daftar Jabatan dan Cost Sales Bawahan"
													class="absolute left-0 right-0 top-full mt-1.5 z-50 w-full rounded-2xl bg-surface-container-highest dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden flex flex-col"
												>
													<div class="p-2 border-b border-slate-200/70 dark:border-slate-800 bg-surface-container-low dark:bg-slate-800/80">
														<div class="flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-surface dark:bg-slate-900 focus-within:ring-2 focus-within:ring-emerald-500/30 transition-all">
															<span class="material-symbols-outlined text-[16px] text-on-surface-variant shrink-0">search</span>
															<input
																type="text"
																bind:this={subSearchInputEl}
																bind:value={subSearchQuery}
																onkeydown={handleSubSearchKeydown}
																placeholder="Cari jabatan / Cost Sales (mis. FORKLIFT, LOTTE)..."
																class="w-full min-w-0 bg-transparent border-0 outline-none text-xs text-on-surface placeholder:text-on-surface-variant/60 focus:ring-0"
															/>
															{#if subSearchQuery}
																<button
																	type="button"
																	onclick={(e) => { e.stopPropagation(); subSearchQuery = ''; subSearchInputEl?.focus(); }}
																	aria-label="Bersihkan pencarian bawahan"
																	class="text-on-surface-variant hover:text-on-surface cursor-pointer shrink-0 flex items-center"
																>
																	<span class="material-symbols-outlined text-[15px]">close</span>
																</button>
															{/if}
														</div>
														<div class="mt-1 px-1 flex items-center justify-between text-[10px] text-on-surface-variant">
															<span>{filteredAvailableSubordinates.length} opsi tersedia</span>
															<span class="hidden sm:inline opacity-75">Enter untuk pilih</span>
														</div>
													</div>

													<div class="max-h-60 overflow-y-auto p-1.5 space-y-1">
														{#if filteredAvailableSubordinates.length === 0}
															<div class="px-3 py-5 text-center text-xs text-on-surface-variant">
																<span class="material-symbols-outlined text-lg block mb-1 opacity-50">search_off</span>
																<span>Tidak ada jabatan / Cost Sales yang cocok</span>
															</div>
														{:else}
															{#each filteredAvailableSubordinates as opt (opt.key)}
																{@const isSelected = newSubordinateToAdd === opt.key}
																<button
																	type="button"
																	role="option"
																	aria-selected={isSelected}
																	onclick={() => selectSubOption(opt.key)}
																	class="w-full text-left px-2.5 py-2 rounded-xl transition-colors cursor-pointer flex flex-col gap-1 {isSelected ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 ring-1 ring-emerald-500/30' : 'hover:bg-surface-container dark:hover:bg-slate-800 text-on-surface'}"
																>
																	<div class="flex items-center justify-between gap-2 min-w-0">
																		<span class="text-xs font-bold truncate">{opt.titleName}</span>
																		<span class="px-1.5 py-0.5 rounded-md text-[10px] font-bold shrink-0 {opt.count > 0 ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'bg-slate-200/70 dark:bg-slate-800 text-on-surface-variant'}">
																			{opt.count} org
																		</span>
																	</div>
																	<div class="flex items-center flex-wrap gap-1.5 text-[10px] min-w-0">
																		<span class="font-mono text-on-surface-variant">{opt.titleCode}</span>
																		{#if opt.costSalesId}
																			<span class="px-1.5 py-0.5 rounded font-bold bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border border-indigo-500/20 truncate max-w-full">
																				{opt.costSalesId}{opt.costSalesName ? ` · ${opt.costSalesName}` : ''}
																			</span>
																		{:else}
																			<span class="px-1.5 py-0.5 rounded font-medium bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20">
																				Belum ada Cost Sales
																			</span>
																		{/if}
																	</div>
																</button>
															{/each}
														{/if}
													</div>
												</div>
											{/if}
										</div>
										<button
											type="button"
											onclick={addSubordinateTitle}
											disabled={!newSubordinateToAdd}
											class="w-full sm:w-auto px-3.5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-bold flex items-center justify-center gap-1 cursor-pointer transition-all shrink-0"
											title="Tambahkan Jabatan Bawahan"
										>
											<span class="material-symbols-outlined text-sm">add</span>
											<span>Tambah</span>
										</button>
									</div>
									<p class="text-[10px] text-slate-400 leading-tight">
										Jabatan & Cost Sales yang dipilih akan melapor langsung ke {name || 'karyawan ini'}.
									</p>
								</div>
							</div>
						</div>

						<!-- DIAGRAM POHON VISUAL 3-LEVEL -->
						<div class="p-4 sm:p-6 rounded-2xl sm:rounded-3xl bg-surface-container-low border border-slate-200/80 dark:border-slate-800/80 space-y-4 min-w-0">
							<div class="text-center space-y-1">
								<span class="px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest bg-primary/10 text-primary border border-primary/20 inline-block">
									Visual Diagram Pohon Hirarki
								</span>
								<h3 class="text-sm font-black text-on-surface">Struktur Lini Komando 3-Tingkat</h3>
							</div>

							<div class="flex flex-col items-center max-w-xl mx-auto pt-2 min-w-0">
								<!-- LEVEL 1: ATASAN LANGSUNG -->
								<div class="w-full sm:w-80 p-3.5 sm:p-4 rounded-2xl border transition-all min-w-0 {selectedAtasanKey ? 'bg-surface border-blue-500/40 shadow-xs' : 'bg-slate-100/60 dark:bg-slate-900/40 border-dashed border-slate-300 dark:border-slate-700 text-center'}">
									<div class="flex items-center justify-between gap-2 pb-2 mb-2 border-b border-slate-200/60 dark:border-slate-800/60">
										<span class="px-2 py-0.5 rounded-md text-[9px] font-black uppercase tracking-wider bg-blue-500/10 text-blue-600 border border-blue-500/20">
											Level 1: Atasan Langsung
										</span>
										{#if selectedAtasanKey}
											<button 
												type="button" 
												onclick={() => selectedAtasanKey = ''}
												class="text-[10px] text-rose-500 hover:underline font-bold cursor-pointer shrink-0"
												title="Hapus Atasan"
											>
												Lepas
											</button>
										{/if}
									</div>

									{#if selectedAtasanKey}
										<div class="flex items-start gap-3 min-w-0">
											<div class="w-10 h-10 rounded-xl bg-blue-500/10 text-blue-600 flex items-center justify-center font-bold text-sm shrink-0 border border-blue-500/20">
												<span class="material-symbols-outlined text-lg">military_tech</span>
											</div>
											<div class="flex-1 min-w-0">
												<h4 class="text-xs font-bold text-on-surface break-words">
													{atasanTitleObj?.name || parsedAtasan.titleCode}
												</h4>
												<p class="text-[10px] font-mono text-slate-400">{parsedAtasan.titleCode}</p>
												<div class="mt-1 flex flex-wrap gap-1">
													{#if parsedAtasan.costSalesId}
														<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border border-indigo-500/20 max-w-full truncate">
															{parsedAtasan.costSalesId}{atasanCostSalesName ? ` · ${atasanCostSalesName}` : ''}
														</span>
													{:else}
														<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20">
															Semua Cost Sales (Legacy)
														</span>
													{/if}
												</div>
												
												<!-- Pejabat Aktif -->
												<div class="mt-2 pt-1.5 border-t border-slate-200/40 dark:border-slate-800/40">
													<p class="text-[10px] font-bold text-slate-500">Pejabat Aktif:</p>
													{#if atasanPersonnel.length > 0}
														<div class="flex flex-col gap-1 mt-1">
															{#each atasanPersonnel as person (person.id)}
																<div class="flex items-center gap-1.5 text-xs text-on-surface font-semibold min-w-0">
																	<span class="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0"></span>
																	<span class="truncate">{person.name}</span>
																	<span class="text-[9px] text-slate-400 font-mono shrink-0">({person.payrollId})</span>
																</div>
															{/each}
														</div>
													{:else}
														<p class="text-[10px] text-amber-600 italic">Belum ada karyawan aktif di jabatan ini</p>
													{/if}
												</div>
											</div>
										</div>
									{:else}
										<div class="py-2 text-on-surface-variant">
											<span class="material-symbols-outlined text-2xl text-slate-400 mb-1">domain</span>
											<p class="text-xs font-bold text-on-surface">Posisi Puncak / Mandiri</p>
											<p class="text-[10px] text-slate-400">Tidak ada atasan langsung di atas jabatan ini</p>
										</div>
									{/if}
								</div>

								<!-- KONEKTOR 1 -> 2 -->
								<div class="flex flex-col items-center my-1.5">
									<div class="w-0.5 h-6 bg-primary/40"></div>
									<span class="px-2 py-0.5 rounded-full bg-surface border border-slate-200 dark:border-slate-700 text-[9px] font-black text-slate-400 -my-2.5 z-10">
										MELAPOR KE ⬇
									</span>
									<div class="w-0.5 h-6 bg-primary/40"></div>
								</div>

								<!-- LEVEL 2: KARYAWAN INI (CURRENT EMPLOYEE) -->
								<div class="w-full sm:w-80 p-3.5 sm:p-4 rounded-2xl bg-surface border-2 border-primary shadow-md relative overflow-hidden min-w-0">
									<div class="absolute top-0 right-0 px-2.5 py-0.5 rounded-bl-xl text-[9px] font-black uppercase tracking-wider bg-primary text-on-primary">
										Karyawan Ini
									</div>

									<div class="flex items-start gap-3 min-w-0">
										<div class="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-primary/10 text-primary flex items-center justify-center font-black text-sm sm:text-base shrink-0 border border-primary/20">
											{name ? name.charAt(0).toUpperCase() : 'E'}
										</div>
										<div class="flex-1 min-w-0 pr-12">
											<h4 class="text-xs font-black text-on-surface truncate">
												{name || 'Nama Karyawan'}
											</h4>
											<p class="text-[11px] font-bold text-primary truncate mt-0.5">
												{titles.find(t => t.code === titleCode)?.name || titleCode || 'Belum Ditentukan'}
											</p>
											<p class="text-[10px] font-mono text-slate-400 mt-0.5">
												NIK: {payrollId || 'EMP'}
											</p>
											<div class="mt-1.5 flex flex-wrap gap-1">
												{#if costSalesId}
													<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border border-indigo-500/20 max-w-full truncate">
														{costSalesId}{currentCostSalesName ? ` · ${currentCostSalesName}` : ''}
													</span>
												{:else}
													<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20">
														Semua Cost Sales (Legacy)
													</span>
												{/if}
											</div>
										</div>
									</div>
								</div>

								<!-- KONEKTOR 2 -> 3 -->
								<div class="flex flex-col items-center my-1.5">
									<div class="w-0.5 h-6 bg-emerald-500/40"></div>
									<span class="px-2 py-0.5 rounded-full bg-surface border border-slate-200 dark:border-slate-700 text-[9px] font-black text-emerald-600 -my-2.5 z-10">
										MEMBAWAHI ⬇
									</span>
									<div class="w-0.5 h-6 bg-emerald-500/40"></div>
								</div>

								<!-- LEVEL 3: TIM BAWAHAN LANGSUNG -->
								<div class="w-full space-y-3 min-w-0">
									<div class="flex items-center justify-between px-1 sm:px-2">
										<span class="px-2 py-0.5 rounded-md text-[9px] font-black uppercase tracking-wider bg-emerald-500/10 text-emerald-600 border border-emerald-500/20">
											Level 3: Tim Bawahan Langsung ({subordinateListWithPersonnel.length} Posisi)
										</span>
									</div>

									{#if subordinateListWithPersonnel.length > 0}
										<div class="grid grid-cols-1 sm:grid-cols-2 gap-3 min-w-0">
											{#each subordinateListWithPersonnel as sub (sub.key)}
												<div class="p-3 rounded-2xl bg-surface border border-slate-200 dark:border-slate-800 shadow-2xs relative group min-w-0">
													<div class="flex items-start justify-between gap-2 min-w-0">
														<div class="flex items-start gap-2.5 min-w-0 flex-1">
															<div class="w-7 h-7 rounded-lg bg-emerald-500/10 text-emerald-600 flex items-center justify-center font-bold text-xs shrink-0 mt-0.5">
																<span class="material-symbols-outlined text-sm">person</span>
															</div>
															<div class="min-w-0 flex-1">
																<h5 class="text-xs font-bold text-on-surface break-words">{sub.name}</h5>
																<p class="text-[10px] font-mono text-slate-400">{sub.code}</p>
																<div class="mt-1 flex flex-wrap gap-1">
																	{#if sub.costSalesId}
																		<span class="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-bold bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border border-indigo-500/20 max-w-full truncate">
																			{sub.costSalesId}{sub.costSalesName ? ` · ${sub.costSalesName}` : ''}
																		</span>
																	{:else}
																		<span class="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20">
																			Semua Cost Sales (Legacy)
																		</span>
																	{/if}
																</div>
															</div>
														</div>
														<button
															type="button"
															onclick={() => removeSubordinateTitle(sub.key)}
															class="w-6 h-6 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 flex items-center justify-center transition-colors cursor-pointer shrink-0"
															title="Hapus Jabatan Bawahan Ini"
														>
															<span class="material-symbols-outlined text-xs">close</span>
														</button>
													</div>

													<!-- Daftar Personel di Jabatan Bawahan -->
													<div class="mt-2 pt-2 border-t border-slate-200/50 dark:border-slate-800/50 text-[10px] min-w-0">
														{#if sub.personnel.length > 0}
															<div class="flex items-center gap-1 text-slate-500 mb-1">
																<span class="font-bold">{sub.personnel.length} Personel Aktif:</span>
															</div>
															<div class="flex flex-wrap gap-1">
																{#each sub.personnel as p (p.id)}
																	<span class="px-1.5 py-0.5 rounded bg-surface-container text-on-surface text-[10px] font-medium truncate max-w-full">
																		{p.name}
																	</span>
																{/each}
															</div>
														{:else}
															<span class="text-slate-400 italic">0 personel saat ini</span>
														{/if}
													</div>
												</div>
											{/each}
										</div>
									{:else}
										<div class="p-4 rounded-2xl bg-surface border border-dashed border-slate-200 dark:border-slate-800 text-center text-on-surface-variant">
											<span class="material-symbols-outlined text-xl text-slate-400 mb-1">group_off</span>
											<p class="text-xs font-bold text-on-surface">Belum Ada Bawahan Langsung</p>
											<p class="text-[10px] text-slate-400">Gunakan dropdown di atas untuk menambahkan jabatan yang melapor ke karyawan ini.</p>
										</div>
									{/if}
								</div>
							</div>
						</div>
					</div>
			</form>

			<!-- Footer -->
			<div class="shrink-0 px-4 py-3 sm:px-6 sm:py-4 border-t border-slate-200 dark:border-slate-800 bg-surface-container-lowest flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-3">
				<div class="text-[11px] text-slate-400 text-center sm:text-left">
					* Kolom dengan tanda bintang wajib diisi
				</div>
				<div class="flex items-center justify-end gap-2 sm:gap-2.5 w-full sm:w-auto">
					<button
						type="button"
						onclick={closeModal}
						disabled={isSubmitting}
						class="flex-1 sm:flex-initial px-4 py-2 rounded-xl text-xs font-bold text-on-surface-variant hover:bg-surface-container transition-colors cursor-pointer disabled:opacity-50 text-center"
					>
						Batal
					</button>
					<button
						type="submit"
						form="edit-employee-form"
						disabled={isSubmitting}
						class="flex-1 sm:flex-initial px-4 sm:px-5 py-2 rounded-xl text-xs font-bold bg-primary text-on-primary hover:bg-primary/90 shadow-sm transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
					>
						{#if isSubmitting}
							<span class="material-symbols-outlined text-sm animate-spin">progress_activity</span>
							<span>Menyimpan...</span>
						{:else}
							<span class="material-symbols-outlined text-sm">save</span>
							<span>Simpan Perubahan</span>
						{/if}
					</button>
				</div>
			</div>
		</div>
	</div>
{/if}
