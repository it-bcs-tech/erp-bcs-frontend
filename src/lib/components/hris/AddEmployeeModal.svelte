<script lang="ts">
	import { untrack } from 'svelte';
	import { enhance } from '$app/forms';
	import { fly, fade } from 'svelte/transition';
	import { addToast } from '$lib/stores/notifications';

	interface Props {
		isOpen: boolean;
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
		defaultPayrollId?: string;
		actionUrl?: string;
		onSaved?: (created: any) => void;
	}

	let {
		isOpen = $bindable(false),
		titles = [],
		divisions = [],
		departments = [],
		costSales = [],
		supervisorMappings = [],
		activePersonnel = [],
		locations = [],
		defaultPayrollId = '',
		actionUrl = '?/createEmployee',
		onSaved
	}: Props = $props();

	let isSubmitting = $state(false);
	let errorMessage = $state('');
	let successMessage = $state('');
	let activeTab = $state<'kepegawaian' | 'pribadi' | 'legalitas' | 'hirarki'>('kepegawaian');

	// Local form state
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
	let cityKtp = $state('Cilegon');
	let education = $state('S1');
	let major = $state('');

	// State Hirarki (Composite key: "titleCode::costSalesId" atau "titleCode")
	let selectedAtasanKey = $state('');
	let selectedSubordinateKeys = $state<string[]>([]);
	let newSubordinateToAdd = $state('');
	let subordinateSearchQuery = $state('');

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

	function formatHierarchyOptionLabel(opt: TitleCostSalesOption): string {
		if (opt.costSalesId) {
			const ccLabel = opt.costSalesName ? `${opt.costSalesName} [${opt.costSalesId}]` : `[${opt.costSalesId}]`;
			return `${opt.titleName} — ${ccLabel} (${opt.count} org)`;
		}
		if (opt.count > 0) {
			return `${opt.titleName} [${opt.titleCode}] (${opt.count} org)`;
		}
		return `${opt.titleName} (Belum ada personel / Cost Sales)`;
	}

	function syncHierarchyWithTitle(tCode: string, ccId: string) {
		const cleanTitle = (tCode || '').trim();
		const cleanCc = (ccId || '').trim();
		newSubordinateToAdd = '';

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

	let wasOpen = $state(false);

	function resetForm() {
		errorMessage = '';
		successMessage = '';
		activeTab = 'kepegawaian';

		payrollId = defaultPayrollId || '';
		name = '';
		email = '';
		phone = '';
		titleCode = '';
		divCode = '';
		deptCode = '';
		costSalesId = '';
		statusKaryawan = 'PERMANENT';
		isActive = 'Y';
		joinDate = new Date().toISOString().slice(0, 10);
		workLocation = locations.find(l => l.code === 'LOC_027')?.code || (locations[0]?.code || 'LOC_027');
		noKtp = '';
		noNpwp = '';
		birthPlace = '';
		birthDate = '';
		gender = 'MALE';
		religion = 'ISLAM';
		maritalStatus = 'TK-0';
		addressKtp = '';
		cityKtp = 'Cilegon';
		education = 'S1';
		major = '';

		selectedAtasanKey = '';
		selectedSubordinateKeys = [];
		newSubordinateToAdd = '';
		subordinateSearchQuery = '';
	}

	// Reset dan inisialisasi form saat modal baru dibuka (di-guard agar tidak re-trigger saat user mengedit form)
	$effect(() => {
		if (isOpen && !wasOpen) {
			wasOpen = true;
			untrack(() => {
				resetForm();
			});
		} else if (!isOpen) {
			wasOpen = false;
		}
	});

	// Filter departemen berdasarkan divisi yang dipilih jika ada
	let filteredDepartments = $derived(
		divCode
			? departments.filter(d => d.divCode === divCode || (!d.divCode && d.code === 'D_71'))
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

	let hasSelectedAtasanInOptions = $derived(
		!selectedAtasanKey || availableAtasanOptions.some(opt => opt.key === selectedAtasanKey)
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
	let availableSubordinatesToAdd = $derived.by(() => {
		const q = subordinateSearchQuery.trim().toLowerCase();
		return titleCostSalesOptions.filter(opt => {
			if (currentEmployeeKey && opt.key === currentEmployeeKey) return false;
			if (!costSalesId && titleCode && opt.titleCode === titleCode) return false;
			if (selectedSubordinateKeys.includes(opt.key)) return false;
			if (q) {
				const haystack = `${opt.titleName} ${opt.titleCode} ${opt.costSalesName} ${opt.costSalesId}`.toLowerCase();
				if (!haystack.includes(q)) return false;
			}
			return true;
		});
	});

	function addSubordinateTitle() {
		if (!newSubordinateToAdd) return;
		if (!selectedSubordinateKeys.includes(newSubordinateToAdd)) {
			selectedSubordinateKeys = [...selectedSubordinateKeys, newSubordinateToAdd];
		}
		newSubordinateToAdd = '';
	}

	function removeSubordinateTitle(keyToRemove: string) {
		selectedSubordinateKeys = selectedSubordinateKeys.filter(k => k !== keyToRemove);
	}

	function closeModal() {
		if (isSubmitting) return;
		isOpen = false;
	}
</script>

{#if isOpen}
	<div class="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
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
			class="relative w-full max-w-4xl bg-surface-container-lowest border border-slate-200 dark:border-slate-800 rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh] z-10"
			transition:fly={{ y: 20, duration: 200 }}
		>
			<!-- Header -->
			<div class="px-6 py-5 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between bg-surface-container-low/40">
				<div class="flex items-center gap-3">
					<div class="w-10 h-10 rounded-2xl bg-primary/10 text-primary flex items-center justify-center shadow-xs">
						<span class="material-symbols-outlined text-xl">person_add</span>
					</div>
					<div>
						<h2 class="text-base font-black text-on-surface tracking-tight">Tambah Karyawan Baru</h2>
						<p class="text-xs text-on-surface-variant font-medium">Lengkapi profil personel dan susunan struktur hirarki organisasi.</p>
					</div>
				</div>
				<button
					type="button"
					onclick={closeModal}
					class="w-8 h-8 rounded-xl flex items-center justify-center text-on-surface-variant hover:text-on-surface hover:bg-surface-container transition-colors cursor-pointer"
					aria-label="Tutup"
				>
					<span class="material-symbols-outlined text-lg">close</span>
				</button>
			</div>

			<!-- Navigation Tabs -->
			<div class="px-6 pt-3 pb-2 border-b border-slate-200/80 dark:border-slate-800 flex gap-2 overflow-x-auto bg-surface-container-lowest">
				<button
					type="button"
					onclick={() => activeTab = 'kepegawaian'}
					class="px-3.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-2 transition-all cursor-pointer whitespace-nowrap {activeTab === 'kepegawaian' ? 'bg-primary text-on-primary shadow-xs' : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container'}"
				>
					<span class="material-symbols-outlined text-sm">badge</span>
					<span>Kepegawaian & Jabatan</span>
				</button>
				<button
					type="button"
					onclick={() => activeTab = 'pribadi'}
					class="px-3.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-2 transition-all cursor-pointer whitespace-nowrap {activeTab === 'pribadi' ? 'bg-primary text-on-primary shadow-xs' : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container'}"
				>
					<span class="material-symbols-outlined text-sm">person</span>
					<span>Data Pribadi</span>
				</button>
				<button
					type="button"
					onclick={() => activeTab = 'legalitas'}
					class="px-3.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-2 transition-all cursor-pointer whitespace-nowrap {activeTab === 'legalitas' ? 'bg-primary text-on-primary shadow-xs' : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container'}"
				>
					<span class="material-symbols-outlined text-sm">description</span>
					<span>Legalitas & Alamat</span>
				</button>
				<button
					type="button"
					onclick={() => activeTab = 'hirarki'}
					class="px-3.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-2 transition-all cursor-pointer whitespace-nowrap {activeTab === 'hirarki' ? 'bg-indigo-600 text-white shadow-xs' : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container'}"
				>
					<span class="material-symbols-outlined text-sm">account_tree</span>
					<span>Struktur & Hirarki Organisasi</span>
					{#if selectedAtasanKey || selectedSubordinateKeys.length > 0}
						<span class="w-1.5 h-1.5 rounded-full bg-emerald-400"></span>
					{/if}
				</button>
			</div>

			<!-- In-Modal Alert Banner -->
			{#if errorMessage}
				<div class="mx-6 mt-4 p-3 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs font-bold flex items-center gap-2.5 animate-in fade-in duration-150">
					<span class="material-symbols-outlined text-lg shrink-0">error</span>
					<span class="flex-1">{errorMessage}</span>
				</div>
			{/if}
			{#if successMessage}
				<div class="mx-6 mt-4 p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-xs font-bold flex items-center gap-2.5 animate-in fade-in duration-150">
					<span class="material-symbols-outlined text-lg shrink-0">check_circle</span>
					<span class="flex-1">{successMessage}</span>
				</div>
			{/if}

			<!-- Form Content (Scrollable) -->
			<form
				method="POST"
				action={actionUrl}
				id="add-employee-form"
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
							const msg = (result.data as any)?.message || 'Karyawan baru berhasil ditambahkan.';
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
							const msg = (result.data as any)?.message || 'Gagal menambahkan karyawan baru.';
							errorMessage = msg;
							addToast({
								title: 'Gagal Menambahkan',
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
						}
					};
				}}
				class="overflow-y-auto p-6 space-y-6 flex-1 text-on-surface"
			>
				<!-- Hidden inputs untuk relasi hirarki yang di-submit form -->
				<input type="hidden" name="title_atasan" value={parsedAtasan.titleCode} />
				<input type="hidden" name="cc_atasan" value={parsedAtasan.costSalesId || ''} />
				<input type="hidden" name="subordinate_titles" value={JSON.stringify(selectedSubordinateKeys.map(parseHierarchyKey))} />

				<!-- ================= TAB 1: DATA KEPEGAWAIAN ================= -->
				<div class:hidden={activeTab !== 'kepegawaian'}>
					<div class="space-y-4">
						<div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
							<div class="space-y-1.5">
								<div class="flex items-center justify-between">
									<label for="new-emp-payroll" class="text-xs font-bold text-on-surface">Employee ID / Payroll ID</label>
									<span class="text-[10px] text-emerald-600 dark:text-emerald-400 font-bold bg-emerald-500/10 px-2 py-0.5 rounded-md">Format: YYMM.NNNN</span>
								</div>
								<input
									id="new-emp-payroll"
									type="text"
									name="payrollId"
									bind:value={payrollId}
									placeholder="Contoh: 2611.4399"
									class="w-full px-3.5 py-2.5 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-bold text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40"
								/>
							</div>

							<div class="space-y-1.5">
								<label for="new-emp-name" class="text-xs font-bold text-on-surface">Nama Lengkap Karyawan <span class="text-rose-500">*</span></label>
								<input
									id="new-emp-name"
									type="text"
									name="nama_karyawan"
									bind:value={name}
									placeholder="Nama lengkap sesuai KTP"
									class="w-full px-3.5 py-2.5 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-bold text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40"
								/>
							</div>

							<div class="space-y-1.5">
								<label for="new-emp-email" class="text-xs font-bold text-on-surface">Alamat Email Perusahaan / Pribadi</label>
								<input
									id="new-emp-email"
									type="email"
									name="email"
									bind:value={email}
									placeholder="karyawan@bcslabs.tech"
									class="w-full px-3.5 py-2.5 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-bold text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40"
								/>
							</div>

							<div class="space-y-1.5">
								<label for="new-emp-phone" class="text-xs font-bold text-on-surface">Nomor Telepon / WhatsApp</label>
								<input
									id="new-emp-phone"
									type="text"
									name="telp1"
									bind:value={phone}
									placeholder="081234567890"
									class="w-full px-3.5 py-2.5 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-bold text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40"
								/>
							</div>

							<div class="space-y-1.5">
								<label for="new-emp-title" class="text-xs font-bold text-on-surface">Jabatan (Title)</label>
								<select
									id="new-emp-title"
									name="title"
									bind:value={titleCode}
									onchange={() => syncHierarchyWithTitle(titleCode, costSalesId)}
									class="w-full px-3.5 py-2.5 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-bold text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40 cursor-pointer"
								>
									<option value="">-- Pilih Jabatan --</option>
									{#each titles.filter(t => (t.active || 'Y').toUpperCase() === 'Y') as t}
										<option value={t.code}>{t.name} ({t.code})</option>
									{/each}
								</select>
							</div>

							<div class="space-y-1.5">
								<label for="new-emp-cost-sales" class="text-xs font-bold text-on-surface">Cost Sales / Unit Proyek</label>
								<select
									id="new-emp-cost-sales"
									name="cost_sales_id"
									bind:value={costSalesId}
									onchange={() => syncHierarchyWithTitle(titleCode, costSalesId)}
									class="w-full px-3.5 py-2.5 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-bold text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40 cursor-pointer"
								>
									<option value="">-- Pilih Cost Sales --</option>
									{#if costSalesId && !costSales.some(cs => cs.code === costSalesId)}
										<option value={costSalesId}>{costSalesId}</option>
									{/if}
									{#each costSales.filter(cs => (cs.active || 'Y').toUpperCase() === 'Y' || cs.code === costSalesId) as cs}
										<option value={cs.code}>{cs.name} ({cs.code})</option>
									{/each}
								</select>
							</div>

							<div class="space-y-1.5">
								<label for="new-emp-div" class="text-xs font-bold text-on-surface">Divisi / Direktorat</label>
								<select
									id="new-emp-div"
									name="div_id"
									bind:value={divCode}
									class="w-full px-3.5 py-2.5 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-bold text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40 cursor-pointer"
								>
									<option value="">-- Pilih Divisi --</option>
									{#each divisions as d}
										<option value={d.code}>{d.name}</option>
									{/each}
								</select>
							</div>

							<div class="space-y-1.5">
								<label for="new-emp-dept" class="text-xs font-bold text-on-surface">Departemen</label>
								<select
									id="new-emp-dept"
									name="dept_id"
									bind:value={deptCode}
									class="w-full px-3.5 py-2.5 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-bold text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40 cursor-pointer"
								>
									<option value="">-- Pilih Departemen --</option>
									{#each filteredDepartments as d}
										<option value={d.code}>{d.name}</option>
									{/each}
								</select>
							</div>

							<div class="space-y-1.5">
								<label for="new-emp-status-karyawan" class="text-xs font-bold text-on-surface">Status Kepegawaian</label>
								<select
									id="new-emp-status-karyawan"
									name="status"
									bind:value={statusKaryawan}
									class="w-full px-3.5 py-2.5 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-bold text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40 cursor-pointer"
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

							<div class="space-y-1.5">
								<label for="new-emp-aktif" class="text-xs font-bold text-on-surface">Status Aktif Bekerja</label>
								<select
									id="new-emp-aktif"
									name="aktif"
									bind:value={isActive}
									class="w-full px-3.5 py-2.5 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-bold text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40 cursor-pointer"
								>
									<option value="Y">Aktif Bekerja (Active)</option>
									<option value="N">Tidak Aktif / Non-Aktif (Inactive)</option>
								</select>
							</div>

							<div class="space-y-1.5">
								<label for="new-emp-lokasi" class="text-xs font-bold text-on-surface">Lokasi Penempatan Kerja</label>
								<select
									id="new-emp-lokasi"
									name="lokasi"
									bind:value={workLocation}
									class="w-full px-3.5 py-2.5 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-bold text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40 cursor-pointer"
								>
									{#each locations as loc}
										<option value={loc.code}>{loc.name}{loc.city ? ` (${loc.city})` : ''} - {loc.code}</option>
									{/each}
								</select>
							</div>

							<div class="space-y-1.5">
								<label for="new-emp-join" class="text-xs font-bold text-on-surface">Tanggal Mulai Bekerja (Join Date)</label>
								<input
									id="new-emp-join"
									type="date"
									name="tgl_masuk"
									bind:value={joinDate}
									class="w-full px-3.5 py-2.5 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-bold text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40"
								/>
							</div>
						</div>
					</div>
				</div>

				<!-- ================= TAB 2: DATA PRIBADI & BIODATA ================= -->
				<div class:hidden={activeTab !== 'pribadi'}>
					<div class="space-y-4">
						<div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
							<div class="space-y-1.5">
								<label for="new-emp-birthplace" class="text-xs font-bold text-on-surface">Tempat Lahir</label>
								<input
									id="new-emp-birthplace"
									type="text"
									name="tempat_lahir"
									bind:value={birthPlace}
									placeholder="Contoh: Cilegon, Serang, Jakarta"
									class="w-full px-3.5 py-2.5 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-bold text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40"
								/>
							</div>

							<div class="space-y-1.5">
								<label for="new-emp-birthdate" class="text-xs font-bold text-on-surface">Tanggal Lahir</label>
								<input
									id="new-emp-birthdate"
									type="date"
									name="tgl_lahir"
									bind:value={birthDate}
									class="w-full px-3.5 py-2.5 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-bold text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40"
								/>
							</div>

							<div class="space-y-1.5">
								<label for="new-emp-gender" class="text-xs font-bold text-on-surface">Jenis Kelamin</label>
								<select
									id="new-emp-gender"
									name="jenis_kelamin"
									bind:value={gender}
									class="w-full px-3.5 py-2.5 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-bold text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40 cursor-pointer"
								>
									<option value="MALE">Laki-Laki (MALE)</option>
									<option value="FEMALE">Perempuan (FEMALE)</option>
								</select>
							</div>

							<div class="space-y-1.5">
								<label for="new-emp-religion" class="text-xs font-bold text-on-surface">Agama</label>
								<select
									id="new-emp-religion"
									name="agama"
									bind:value={religion}
									class="w-full px-3.5 py-2.5 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-bold text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40 cursor-pointer"
								>
									<option value="ISLAM">ISLAM</option>
									<option value="KRISTEN">KRISTEN</option>
									<option value="KATOLIK">KATOLIK</option>
									<option value="HINDU">HINDU</option>
									<option value="BUDDHA">BUDDHA</option>
									<option value="KONGHUCU">KONGHUCU</option>
								</select>
							</div>

							<div class="space-y-1.5">
								<label for="new-emp-marital" class="text-xs font-bold text-on-surface">Status Pernikahan / PTKP</label>
								<select
									id="new-emp-marital"
									name="marital_status"
									bind:value={maritalStatus}
									class="w-full px-3.5 py-2.5 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-bold text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40 cursor-pointer"
								>
									<option value="TK-0">Tidak Kawin / Belum Menikah (TK-0)</option>
									<option value="K-0">Kawin / Menikah Tanpa Tanggungan (K-0)</option>
									<option value="K-1">Kawin Tanggungan 1 Anak (K-1)</option>
									<option value="K-2">Kawin Tanggungan 2 Anak (K-2)</option>
									<option value="K-3">Kawin Tanggungan 3 Anak (K-3)</option>
								</select>
							</div>

							<div class="space-y-1.5">
								<label for="new-emp-edu" class="text-xs font-bold text-on-surface">Pendidikan Terakhir</label>
								<select
									id="new-emp-edu"
									name="pendidikan_terakhir"
									bind:value={education}
									class="w-full px-3.5 py-2.5 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-bold text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40 cursor-pointer"
								>
									<option value="SMA/SMK">SMA / SMK Sederajat</option>
									<option value="D3">Diploma 3 (D3)</option>
									<option value="D4">Diploma 4 (D4)</option>
									<option value="S1">Strata 1 (S1)</option>
									<option value="S2">Magister / Strata 2 (S2)</option>
									<option value="S3">Doktor / Strata 3 (S3)</option>
								</select>
							</div>

							<div class="space-y-1.5 sm:col-span-2">
								<label for="new-emp-major" class="text-xs font-bold text-on-surface">Jurusan / Program Studi</label>
								<input
									id="new-emp-major"
									type="text"
									name="jurusan"
									bind:value={major}
									placeholder="Contoh: Teknik Informatika, Manajemen, Akuntansi"
									class="w-full px-3.5 py-2.5 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-bold text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40"
								/>
							</div>
						</div>
					</div>
				</div>

				<!-- ================= TAB 3: LEGALITAS & DOKUMEN ================= -->
				<div class:hidden={activeTab !== 'legalitas'}>
					<div class="space-y-4">
						<div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
							<div class="space-y-1.5">
								<label for="new-emp-ktp" class="text-xs font-bold text-on-surface">Nomor KTP (NIK 16 Digit)</label>
								<input
									id="new-emp-ktp"
									type="text"
									name="no_ktp"
									bind:value={noKtp}
									maxlength="16"
									placeholder="Contoh: 367201..."
									class="w-full px-3.5 py-2.5 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-bold text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40 font-mono"
								/>
							</div>

							<div class="space-y-1.5">
								<label for="new-emp-npwp" class="text-xs font-bold text-on-surface">Nomor NPWP</label>
								<input
									id="new-emp-npwp"
									type="text"
									name="no_npwp"
									bind:value={noNpwp}
									placeholder="Contoh: 09.123.456.7-412.000"
									class="w-full px-3.5 py-2.5 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-bold text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40 font-mono"
								/>
							</div>

							<div class="space-y-1.5 sm:col-span-2">
								<label for="new-emp-alamat" class="text-xs font-bold text-on-surface">Alamat Domisili KTP</label>
								<textarea
									id="new-emp-alamat"
									name="alamat_ktp"
									bind:value={addressKtp}
									rows="2"
									placeholder="Nama jalan, RT/RW, Kelurahan, Kecamatan"
									class="w-full px-3.5 py-2.5 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-bold text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40 resize-none"
								></textarea>
							</div>

							<div class="space-y-1.5">
								<label for="new-emp-kota" class="text-xs font-bold text-on-surface">Kota / Kabupaten KTP</label>
								<input
									id="new-emp-kota"
									type="text"
									name="kota_ktp"
									bind:value={cityKtp}
									placeholder="Cilegon"
									class="w-full px-3.5 py-2.5 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-bold text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/40"
								/>
							</div>
						</div>
					</div>
				</div>

				<!-- ================= TAB 4: HIRARKI & STRUKTUR ORGANISASI ================= -->
				<div class:hidden={activeTab !== 'hirarki'}>
					<div class="space-y-6">
						<!-- Konfigurasi Atasan & Bawahan -->
						<div class="grid grid-cols-1 md:grid-cols-2 gap-6">
							<!-- Bagian Atasan -->
							<div class="p-4 rounded-2xl bg-surface-container-low/60 border border-slate-200/80 dark:border-slate-800 space-y-3">
								<div class="flex items-center gap-2 text-indigo-600 dark:text-indigo-400">
									<span class="material-symbols-outlined text-base">supervisor_account</span>
									<span class="text-xs font-bold uppercase tracking-wider">Atasan Langsung (Direct Manager)</span>
								</div>
								
								<div class="space-y-1.5">
									<label for="new-atasan-title-select" class="text-[11px] font-bold text-on-surface-variant">Jabatan & Cost Sales Atasan</label>
									<select
										id="new-atasan-title-select"
										bind:value={selectedAtasanKey}
										class="w-full px-3 py-2 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-bold text-on-surface focus:outline-none focus:ring-2 focus:ring-indigo-500/40 cursor-pointer"
									>
										<option value="">-- Tanpa Atasan (Direksi / Puncak) --</option>
										{#if selectedAtasanKey && !hasSelectedAtasanInOptions}
											<option value={selectedAtasanKey}>
												{atasanTitleObj?.name || parsedAtasan.titleCode} — {parsedAtasan.costSalesId ? `${atasanCostSalesName || parsedAtasan.costSalesId} [${parsedAtasan.costSalesId}]` : 'Semua Cost Sales (Legacy)'}
											</option>
										{/if}
										{#each availableAtasanOptions as opt (opt.key)}
											<option value={opt.key}>{formatHierarchyOptionLabel(opt)}</option>
										{/each}
									</select>
								</div>

								{#if selectedAtasanKey}
									<div class="pt-2 border-t border-slate-200/60 dark:border-slate-800 space-y-1.5">
										<div>
											{#if parsedAtasan.costSalesId}
												<span class="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border border-indigo-500/20">
													{parsedAtasan.costSalesId}{atasanCostSalesName ? ` · ${atasanCostSalesName}` : ''}
												</span>
											{:else}
												<span class="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20">
													Semua Cost Sales (Legacy)
												</span>
											{/if}
										</div>
										<p class="text-[10px] uppercase font-bold tracking-wider text-on-surface-variant">Personel Pejabat Saat Ini:</p>
										{#if atasanPersonnel.length > 0}
											<div class="space-y-1.5 max-h-32 overflow-y-auto pr-1">
												{#each atasanPersonnel as person (person.id)}
													<div class="flex items-center gap-2 p-1.5 rounded-lg bg-surface-container text-xs font-semibold">
														<span class="material-symbols-outlined text-sm text-primary">person</span>
														<span class="text-on-surface font-bold">{person.name}</span>
														<span class="text-[10px] text-on-surface-variant font-mono">({person.payrollId})</span>
													</div>
												{/each}
											</div>
										{:else}
											<p class="text-xs text-amber-600 dark:text-amber-400 italic">Posisi jabatan atasan ini saat ini belum memiliki pejabat aktif (kosong).</p>
										{/if}
									</div>
								{/if}
							</div>

							<!-- Bagian Bawahan -->
							<div class="p-4 rounded-2xl bg-surface-container-low/60 border border-slate-200/80 dark:border-slate-800 space-y-3">
								<div class="flex items-center gap-2 text-indigo-600 dark:text-indigo-400">
									<span class="material-symbols-outlined text-base">groups</span>
									<span class="text-xs font-bold uppercase tracking-wider">Tim Bawahan Langsung (Subordinates)</span>
								</div>

								<!-- Quick Search Filter Bawahan -->
								<div class="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-surface focus-within:ring-2 focus-within:ring-indigo-500/30 transition-all">
									<span class="material-symbols-outlined text-sm text-on-surface-variant">search</span>
									<input
										type="text"
										bind:value={subordinateSearchQuery}
										placeholder="Cari jabatan / Cost Sales (mis. FORKLIFT, LOTTE, CC107)..."
										class="w-full bg-transparent border-0 outline-none text-xs text-on-surface placeholder:text-on-surface-variant/60 focus:ring-0"
									/>
									{#if subordinateSearchQuery}
										<button
											type="button"
											onclick={() => subordinateSearchQuery = ''}
											class="text-on-surface-variant hover:text-on-surface cursor-pointer"
											title="Bersihkan pencarian"
										>
											<span class="material-symbols-outlined text-sm">close</span>
										</button>
									{/if}
								</div>

								<!-- Input Tambah Bawahan -->
								<div class="flex gap-2">
									<select
										bind:value={newSubordinateToAdd}
										class="flex-1 min-w-0 px-3 py-2 rounded-xl bg-surface border border-slate-300 dark:border-slate-700 text-xs font-bold text-on-surface focus:outline-none focus:ring-2 focus:ring-indigo-500/40 cursor-pointer"
									>
										<option value="">
											{subordinateSearchQuery
												? `-- Pilih Bawahan (${availableSubordinatesToAdd.length} cocok) --`
												: '-- Pilih Jabatan & Cost Sales Bawahan --'}
										</option>
										{#each availableSubordinatesToAdd as opt (opt.key)}
											<option value={opt.key}>{formatHierarchyOptionLabel(opt)}</option>
										{/each}
									</select>
									<button
										type="button"
										onclick={addSubordinateTitle}
										disabled={!newSubordinateToAdd}
										class="px-3 py-2 rounded-xl bg-indigo-600 text-white font-bold text-xs hover:bg-indigo-700 transition-colors disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1 shrink-0 cursor-pointer"
									>
										<span class="material-symbols-outlined text-sm">add</span>
										<span>Tambah</span>
									</button>
								</div>

								<!-- Daftar Bawahan Terpilih -->
								<div class="space-y-1.5 max-h-40 overflow-y-auto pr-1">
									{#if subordinateListWithPersonnel.length > 0}
										{#each subordinateListWithPersonnel as sub (sub.key)}
											<div class="flex items-center justify-between p-2 rounded-xl bg-surface border border-slate-200/60 dark:border-slate-800 text-xs">
												<div class="min-w-0 pr-2">
													<p class="font-bold text-on-surface truncate">{sub.name}</p>
													<div class="mt-0.5 mb-0.5">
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
													<p class="text-[10px] text-on-surface-variant font-mono truncate">
														{sub.personnel.length > 0 ? `${sub.personnel.length} Personel Aktif (${sub.personnel.map(p => p.name).slice(0, 2).join(', ')}${sub.personnel.length > 2 ? '...' : ''})` : 'Belum ada pejabat aktif'}
													</p>
												</div>
												<button
													type="button"
													onclick={() => removeSubordinateTitle(sub.key)}
													class="text-rose-500 hover:text-rose-700 p-1 rounded-lg hover:bg-rose-500/10 transition-colors cursor-pointer shrink-0"
													title="Hapus dari bawahan"
												>
													<span class="material-symbols-outlined text-sm">delete</span>
												</button>
											</div>
										{/each}
									{:else}
										<p class="text-xs text-on-surface-variant italic py-2">Belum ada jabatan bawahan langsung yang ditetapkan.</p>
									{/if}
								</div>
							</div>
						</div>

						<!-- Visual Org Tree Preview -->
						<div class="p-5 rounded-2xl bg-surface-container-lowest border border-slate-200 dark:border-slate-800">
							<div class="flex items-center justify-between mb-4 pb-2 border-b border-slate-200/80 dark:border-slate-800">
								<div class="flex items-center gap-2 text-primary font-bold text-xs uppercase tracking-wider">
									<span class="material-symbols-outlined text-base">schema</span>
									<span>Bagan Hirarki Organisasi Visual</span>
								</div>
								<span class="text-[10px] text-on-surface-variant">Pratinjau struktur pelaporan</span>
							</div>

							<div class="flex flex-col items-center py-2 space-y-4">
								<!-- Level 1: Atasan -->
								<div class="flex flex-col items-center">
									{#if selectedAtasanKey}
										<div class="px-4 py-2.5 rounded-2xl bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 text-center shadow-xs min-w-[200px] max-w-xs animate-in fade-in duration-200">
											<span class="text-[10px] font-black tracking-wider uppercase text-indigo-600 dark:text-indigo-400 block mb-0.5">Atasan Langsung</span>
											<p class="text-xs font-bold text-on-surface truncate">{atasanTitleObj ? atasanTitleObj.name : parsedAtasan.titleCode}</p>
											<div class="mt-1">
												{#if parsedAtasan.costSalesId}
													<span class="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-bold bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-500/20 max-w-full truncate">
														{parsedAtasan.costSalesId}{atasanCostSalesName ? ` · ${atasanCostSalesName}` : ''}
													</span>
												{:else}
													<span class="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/20">
														Semua Cost Sales (Legacy)
													</span>
												{/if}
											</div>
											{#if atasanPersonnel.length > 0}
												<p class="text-[10px] text-on-surface-variant font-medium mt-1">
													{atasanPersonnel[0].name} {atasanPersonnel.length > 1 ? `(+${atasanPersonnel.length - 1})` : ''}
												</p>
											{/if}
										</div>
									{:else}
										<div class="px-3.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800/60 border border-dashed border-slate-300 dark:border-slate-700 text-center text-on-surface-variant text-[11px] font-medium">
											Level Puncak / Tanpa Atasan
										</div>
									{/if}

									<!-- Garis Penghubung Ke Karyawan -->
									<div class="w-0.5 h-6 bg-slate-300 dark:bg-slate-700"></div>
								</div>

								<!-- Level 2: Karyawan Baru (Fokus) -->
								<div class="px-5 py-3 rounded-2xl bg-primary text-on-primary text-center shadow-md min-w-[220px] max-w-sm ring-4 ring-primary/20">
									<span class="text-[9px] font-black tracking-widest uppercase bg-white/20 text-white px-2 py-0.5 rounded-full inline-block mb-1">
										Karyawan Baru (Target)
									</span>
									<p class="text-sm font-extrabold truncate">{name.trim() || 'Nama Karyawan Baru'}</p>
									<p class="text-xs font-medium text-white/90 mt-0.5 truncate">
										{titles.find(t => t.code === titleCode)?.name || 'Pilih Jabatan'}
									</p>
									<div class="mt-1">
										{#if costSalesId}
											<span class="inline-flex items-center px-2 py-0.5 rounded text-[9px] font-bold bg-white/15 text-white border border-white/25 max-w-full truncate">
												{costSalesId}{currentCostSalesName ? ` · ${currentCostSalesName}` : ''}
											</span>
										{:else}
											<span class="inline-flex items-center px-2 py-0.5 rounded text-[9px] font-bold bg-white/15 text-white/90 border border-white/20">
												Semua Cost Sales (Legacy)
											</span>
										{/if}
									</div>
									{#if payrollId}
										<p class="text-[10px] font-mono opacity-80 mt-0.5">{payrollId}</p>
									{/if}
								</div>

								<!-- Level 3: Bawahan Langsung -->
								{#if selectedSubordinateKeys.length > 0}
									<div class="w-full flex flex-col items-center">
										<!-- Garis Penghubung Ke Bawah -->
										<div class="w-0.5 h-6 bg-slate-300 dark:bg-slate-700"></div>

										<!-- Cabang Horizontal -->
										{#if selectedSubordinateKeys.length > 1}
											<div class="w-3/4 max-w-md h-0.5 bg-slate-300 dark:bg-slate-700 mb-2"></div>
										{/if}

										<!-- Grid Bawahan -->
										<div class="flex flex-wrap justify-center gap-3 w-full">
											{#each subordinateListWithPersonnel as sub (sub.key)}
												<div class="px-3 py-2 rounded-xl bg-surface-container border border-slate-200/80 dark:border-slate-800 text-center shadow-2xs min-w-[160px] max-w-[220px]">
													<span class="text-[9px] font-bold text-on-surface-variant uppercase tracking-wider block mb-0.5">Bawahan</span>
													<p class="text-xs font-bold text-on-surface truncate">{sub.name}</p>
													<div class="mt-1">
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
													{#if sub.personnel.length > 0}
														<p class="text-[10px] text-emerald-600 dark:text-emerald-400 font-medium truncate mt-1">
															{sub.personnel.length} Orang ({sub.personnel[0].name})
														</p>
													{:else}
														<p class="text-[10px] text-on-surface-variant italic mt-1">Posisi Kosong</p>
													{/if}
												</div>
											{/each}
										</div>
									</div>
								{:else}
									<div class="pt-2">
										<span class="text-[11px] text-on-surface-variant italic">Karyawan ini tidak memiliki tim bawahan langsung.</span>
									</div>
								{/if}
							</div>
						</div>
					</div>
				</div>
			</form>

			<!-- Footer Actions -->
			<div class="px-6 py-4 border-t border-slate-200/80 dark:border-slate-800 flex items-center justify-between bg-surface-container-low/40">
				<div class="text-[11px] text-on-surface-variant">
					<span class="font-bold text-rose-500">*</span> Wajib diisi
				</div>
				<div class="flex items-center gap-2.5">
					<button
						type="button"
						onclick={closeModal}
						disabled={isSubmitting}
						class="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold text-on-surface hover:bg-surface-container transition-colors cursor-pointer disabled:opacity-50"
					>
						Batal
					</button>
					<button
						type="submit"
						form="add-employee-form"
						disabled={isSubmitting}
						class="px-5 py-2 rounded-xl bg-primary text-on-primary text-xs font-bold hover:bg-primary/90 transition-colors shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
					>
						{#if isSubmitting}
							<span class="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin"></span>
							<span>Menyimpan...</span>
						{:else}
							<span class="material-symbols-outlined text-base">save</span>
							<span>Simpan Karyawan Baru</span>
						{/if}
					</button>
				</div>
			</div>
		</div>
	</div>
{/if}