// =========================================================================
// 0. THEME MANAGEMENT (LIGHT & DARK MODE)
// =========================================================================
const THEME_STORAGE_KEY = 'checkstock_theme';

function getPreferredTheme() {
    try {
        const saved = localStorage.getItem(THEME_STORAGE_KEY);
        if (saved === 'light' || saved === 'dark') return saved;
    } catch (e) {}
    return (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches)
        ? 'dark'
        : 'light';
}

function applyTheme(theme) {
    const isDark = theme === 'dark';
    document.documentElement.classList.toggle('dark', isDark);

    const icon = document.getElementById('theme-icon');
    const label = document.getElementById('theme-label');
    if (icon) icon.setAttribute('data-lucide', isDark ? 'sun' : 'moon');
    if (label) label.textContent = isDark ? 'สว่าง' : 'มืด';
    if (window.lucide) lucide.createIcons();
}

function toggleTheme() {
    const next = document.documentElement.classList.contains('dark') ? 'light' : 'dark';
    try {
        localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch (e) {}
    applyTheme(next);
}

// =========================================================================
// 1. STATE & SUPABASE CLIENT INITIALIZATION
// =========================================================================
let supabaseClient = null;
let realtimeChannel = null;
let isConnected = false;
let products = [];
let qcCategory = 'ALL';
// เก็บยอดที่กดแก้รอสรุปยืนยัน: { [productId]: { id, newStock } }
let pendingChanges = {};
let showDeleteRequested = false;

function updateConnectionBadge(connected, labelDesktop, labelMobile) {
    isConnected = connected;
    const badge = document.getElementById('db-status-badge');
    const dot = document.getElementById('db-status-dot');
    const txtDesktop = document.getElementById('db-status-text');
    const txtMobile = document.getElementById('db-status-text-mobile');
    const refreshBtn = document.getElementById('btn-refresh-db');

    if (connected) {
        badge.className = 'px-2.5 py-1.5 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800/70 text-emerald-800 dark:text-emerald-300 rounded-xl text-[11px] sm:text-xs font-semibold flex items-center gap-1.5';
        dot.textContent = '🟢';
        txtDesktop.textContent = labelDesktop || 'เชื่อมต่อ Supabase แล้ว';
        txtMobile.textContent = labelMobile || 'ออนไลน์';
        refreshBtn.classList.remove('hidden');
    } else {
        badge.className = 'px-2.5 py-1.5 bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800/70 text-amber-800 dark:text-amber-300 rounded-xl text-[11px] sm:text-xs font-semibold flex items-center gap-1.5';
        dot.textContent = '🟡';
        txtDesktop.textContent = labelDesktop || 'ยังไม่ได้เชื่อมต่อฐานข้อมูล';
        txtMobile.textContent = labelMobile || 'ออฟไลน์';
        refreshBtn.classList.add('hidden');
    }
}

async function initApp() {
    const cfg = getSupabaseConfig();
    if (!cfg.url || !cfg.key) {
        updateConnectionBadge(false, 'ไม่พบค่า Supabase URL/Key ใน config.js', 'ออฟไลน์');
        products = [];
        populateBrandDropdown();
        renderQuickCheck();
        return;
    }

    try {
        supabaseClient = window.supabase.createClient(cfg.url, cfg.key);
        await fetchProductsFromSupabase();
        subscribeRealtime();
    } catch (err) {
        console.error('Supabase init error:', err);
        updateConnectionBadge(false, 'เชื่อมต่อไม่สำเร็จ (ตรวจสอบ config.js)', 'ผิดพลาด');
        products = [];
        populateBrandDropdown();
        renderQuickCheck();
        showToast('ไม่สามารถเชื่อมต่อ Supabase ได้ กรุณาตรวจสอบค่าใน config.js', 'error');
    }
}

async function fetchProductsFromSupabase() {
    if (!supabaseClient) return;
    const loadingEl = document.getElementById('qc-loading');
    loadingEl.classList.remove('hidden');

    try {
        const { data, error } = await supabaseClient
            .from('products')
            .select('*')
            .order('id', { ascending: true });

        loadingEl.classList.add('hidden');
        if (error) throw error;

        updateConnectionBadge(true, 'เชื่อมต่อ Supabase แล้ว', 'ออนไลน์');
        products = data || [];
        populateBrandDropdown();
        renderQuickCheck();
    } catch (err) {
        loadingEl.classList.add('hidden');
        console.error('Fetch error:', err);
        updateConnectionBadge(false, 'เชื่อมต่อฐานข้อมูลไม่สำเร็จ', 'ผิดพลาด');
        products = [];
        populateBrandDropdown();
        renderQuickCheck();
        showToast(`เกิดข้อผิดพลาดจาก Supabase: ${err.message || 'ตรวจสอบชื่อตาราง products'}`, 'error');
    }
}

async function refreshFromDatabase() {
    if (!isConnected) return;
    await fetchProductsFromSupabase();
    showToast('ซิงค์ข้อมูลล่าสุดจาก Supabase เรียบร้อย', 'success');
}

function subscribeRealtime() {
    if (!supabaseClient) return;
    if (realtimeChannel) {
        supabaseClient.removeChannel(realtimeChannel);
    }

    realtimeChannel = supabaseClient
        .channel('public:products')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'products' }, (payload) => {
            if (payload.eventType === 'UPDATE' && payload.new) {
                const idx = products.findIndex(p => p.id === payload.new.id);
                if (idx !== -1 && (products[idx].stock !== payload.new.stock || products[idx].updated_at !== payload.new.updated_at || products[idx].delete_requested !== payload.new.delete_requested)) {
                    products[idx] = { ...products[idx], ...payload.new };
                    renderQuickCheck();
                }
            } else if (payload.eventType === 'INSERT' || payload.eventType === 'DELETE') {
                fetchProductsFromSupabase();
            }
        })
        .subscribe();
}

// =========================================================================
// 2. ADD NEW PRODUCT LOGIC
// =========================================================================
const DEFAULT_CATEGORIES = [
    'อาหารสุนัข',
    'อาหารแมว',
    'อาหารสัตว์อื่นๆ'
];

function getAllCategories() {
    const customCats = [...new Set(
        products
            .filter(p => !p.delete_requested)
            .map(p => (p.category || '').trim())
            .filter(c => c && !DEFAULT_CATEGORIES.includes(c))
    )].sort();
    return [...DEFAULT_CATEGORIES, ...customCats];
}

function renderCategoryPills() {
    const wrap = document.getElementById('qc-category-dynamic');
    if (!wrap) return;

    const allCats = getAllCategories();
    wrap.innerHTML = allCats.map(cat => {
        const isActive = qcCategory === cat;
        const safeCat = cat.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
        const safeJs = cat.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
        const cls = isActive
            ? 'cat-pill px-3.5 py-2 rounded-xl text-xs font-bold bg-slate-800 text-white whitespace-nowrap transition'
            : 'cat-pill px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 whitespace-nowrap transition';
        return `<button onclick="setQcCategory('${safeJs}')" class="${cls}">${safeCat}</button>`;
    }).join('');
}

function syncCategorySelectOptions(selectedValue) {
    const select = document.getElementById('add-category');
    if (!select) return;

    const allCats = getAllCategories();
    select.innerHTML =
        allCats.map(c => `<option value="${c.replace(/"/g, '&quot;')}">${c}</option>`).join('') +
        `<option value="__CUSTOM__">+ เพิ่มหมวดหมู่เอง...</option>`;

    if (selectedValue && allCats.includes(selectedValue)) {
        select.value = selectedValue;
    } else if (qcCategory !== 'ALL' && qcCategory !== 'LOW_ONLY' && allCats.includes(qcCategory)) {
        select.value = qcCategory;
    } else {
        select.value = DEFAULT_CATEGORIES[0];
    }
    handleAddCategoryChange();
}

function handleAddCategoryChange() {
    const select = document.getElementById('add-category');
    const customInput = document.getElementById('add-category-custom');
    if (!select || !customInput) return;

    const isCustom = select.value === '__CUSTOM__';
    customInput.classList.toggle('hidden', !isCustom);
    customInput.required = isCustom;
    if (isCustom) {
        setTimeout(() => customInput.focus(), 30);
    } else {
        customInput.value = '';
    }
}

function openAddProductModal() {
    document.getElementById('form-add-product').reset();
    syncCategorySelectOptions();
    openModal('modal-add-product');
}

async function submitAddProduct(event) {
    event.preventDefault();

    const btn = document.getElementById('btn-submit-add-product');
    const origText = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'กำลังบันทึก...';

    const nowIso = new Date().toISOString();
    const rawCategory = document.getElementById('add-category').value;
    const customCategory = (document.getElementById('add-category-custom')?.value || '').trim();
    const finalCategory = rawCategory === '__CUSTOM__' ? customCategory : rawCategory;

    if (!finalCategory) {
        showToast('กรุณาพิมพ์ชื่อหมวดหมู่ใหม่ก่อนบันทึก', 'warning');
        btn.disabled = false;
        btn.textContent = origText;
        return;
    }

    const newItem = {
        category: finalCategory,
        brand: document.getElementById('add-brand').value.trim(),
        name: document.getElementById('add-name').value.trim(),
        unit: document.getElementById('add-unit').value.trim(),
        stock: Math.max(0, parseInt(document.getElementById('add-stock').value, 10) || 0),
        min_stock: Math.max(0, parseInt(document.getElementById('add-min-stock').value, 10) || 0),
        barcode: document.getElementById('add-barcode').value.trim() || null,
        cost_price: parseFloat(document.getElementById('add-cost').value) || null,
        updated_at: nowIso
    };

    try {
        if (isConnected && supabaseClient) {
            const { data, error } = await supabaseClient
                .from('products')
                .insert([newItem])
                .select()
                .single();

            if (error) throw error;
            products.push({ ...newItem, ...data, updated_at: data?.updated_at || nowIso });
            showToast(`เพิ่ม "${newItem.name}" ลง Supabase เรียบร้อย!`, 'success');
        } else {
            const fakeId = products.length ? Math.max(...products.map(p => Number(p.id))) + 1 : 1;
            products.push({ id: fakeId, ...newItem });
            showToast(`เพิ่ม "${newItem.name}" (ออฟไลน์ชั่วคราว)`, 'warning');
        }

        closeModal('modal-add-product');
        populateBrandDropdown();
        renderQuickCheck();
    } catch (err) {
        console.error('Add product error:', err);
        showToast(`เพิ่มสินค้าไม่สำเร็จ: ${err.message || 'ตรวจสอบสิทธิ์ Supabase'}`, 'error');
    } finally {
        btn.disabled = false;
        btn.textContent = origText;
    }
}

// =========================================================================
// 3. UTILITIES & MODALS
// =========================================================================
function openModal(id) {
    document.getElementById(id).classList.remove('hidden');
    lucide.createIcons();
}

function closeModal(id) {
    document.getElementById(id).classList.add('hidden');
}

function showToast(msg, type = 'success') {
    const container = document.getElementById('toast-container');
    const el = document.createElement('div');
    const style = type === 'success' ? 'bg-slate-900 text-white' : (type === 'warning' ? 'bg-amber-600 text-white' : 'bg-rose-600 text-white');
    const icon = type === 'success' ? 'check-circle-2' : 'alert-circle';
    el.className = `${style} px-4 py-2.5 rounded-xl shadow-lg text-xs font-medium flex items-center gap-2 transition-all duration-300 opacity-0 translate-y-2 max-w-sm`;
    el.innerHTML = `<i data-lucide="${icon}" class="w-4 h-4 shrink-0"></i><span>${msg}</span>`;
    container.appendChild(el);
    lucide.createIcons();
    requestAnimationFrame(() => el.classList.remove('opacity-0', 'translate-y-2'));
    setTimeout(() => {
        el.classList.add('opacity-0', 'translate-y-2');
        setTimeout(() => el.remove(), 300);
    }, 2500);
}

function formatUpdatedAgo(isoString) {
    if (!isoString) return 'ยังไม่บันทึกเวลา';
    const ts = new Date(isoString).getTime();
    if (Number.isNaN(ts)) return 'ยังไม่บันทึกเวลา';

    const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (diffSec < 30) return 'เพิ่งแก้';
    if (diffSec < 60) return `${diffSec} วิก่อน`;
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin} นาทีก่อน`;
    const diffHour = Math.floor(diffMin / 60);
    if (diffHour < 24) return `${diffHour} ชม.ก่อน`;

    return new Date(isoString).toLocaleString('th-TH', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit'
    });
}

// =========================================================================
// 4. CLEAN WALK-THROUGH SHELF CHECK CARDS & REAL-TIME UPDATES
// =========================================================================
function populateBrandDropdown() {
    const select = document.getElementById('qc-brand');
    const current = select.value;

    const relevantProducts = (qcCategory === 'ALL' || qcCategory === 'LOW_ONLY')
        ? products
        : products.filter(p => p.category === qcCategory);

    const brands = [...new Set(relevantProducts.map(p => p.brand))].sort();
    select.innerHTML = `<option value="ALL">ทุกแบรนด์ (${brands.length})</option>` +
        brands.map(b => `<option value="${b}">${b}</option>`).join('');

    if (brands.includes(current)) {
        select.value = current;
    } else {
        select.value = 'ALL';
    }
}

function setQcCategory(cat) {
    qcCategory = cat;
    const allBtn = document.getElementById('cat-pill-ALL');
    const lowBtn = document.getElementById('cat-pill-LOW_ONLY');

    if (allBtn) {
        allBtn.className = cat === 'ALL'
            ? 'cat-pill px-3.5 py-2 rounded-xl text-xs font-bold bg-slate-800 text-white whitespace-nowrap transition'
            : 'cat-pill px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 whitespace-nowrap transition';
    }
    if (lowBtn) {
        lowBtn.classList.toggle('bg-slate-800', cat === 'LOW_ONLY');
        lowBtn.classList.toggle('text-white', cat === 'LOW_ONLY');
    }

    renderCategoryPills();
    populateBrandDropdown();
    renderQuickCheck();
}

function clearQcSearch() {
    const inp = document.getElementById('qc-search');
    inp.value = '';
    document.getElementById('qc-clear-btn').classList.add('hidden');
    renderQuickCheck();
    inp.focus();
}

function renderQuickCheck() {
    const query = document.getElementById('qc-search').value.trim().toLowerCase();
    const brandFilter = document.getElementById('qc-brand').value;
    document.getElementById('qc-clear-btn').classList.toggle('hidden', query.length === 0);

    const deleteReqList = products.filter(p => Boolean(p.delete_requested));
    const activeProducts = products.filter(p => !p.delete_requested);
    renderCategoryPills();

    const lowStockList = activeProducts.filter(p => Number(p.stock) <= Number(p.min_stock));
    const hasLowStock = lowStockList.length > 0;

    const delCountEl = document.getElementById('badge-del-req-count');
    if (delCountEl) delCountEl.textContent = deleteReqList.length;

    document.getElementById('pill-all-count').textContent = activeProducts.length;
    document.getElementById('badge-low-top').textContent = lowStockList.length;
    document.getElementById('pill-low-count').textContent = lowStockList.length;

    // ซ่อน/แสดงป้ายและปุ่ม "ของใกล้หมด" ตามจำนวนจริง
    const lowBadgeWrap = document.getElementById('badge-low-top-wrap');
    const lowPillBtn = document.getElementById('cat-pill-LOW_ONLY');
    if (lowBadgeWrap) lowBadgeWrap.classList.toggle('hidden', !hasLowStock);
    if (lowPillBtn) lowPillBtn.classList.toggle('hidden', !hasLowStock);

    // ถ้าเปิดดูแท็บเฉพาะของใกล้หมดอยู่ แล้วของใกล้หมดเหลือ 0 ให้สลับกลับ "ทั้งหมด"
    if (!hasLowStock && qcCategory === 'LOW_ONLY') {
        setQcCategory('ALL');
        return;
    }

    const filtered = activeProducts
        .filter(p => {
            let matchCat = true;
            if (qcCategory === 'LOW_ONLY') matchCat = Number(p.stock) <= Number(p.min_stock);
            else if (qcCategory !== 'ALL') matchCat = p.category === qcCategory;

            const matchBrand = brandFilter === 'ALL' || p.brand === brandFilter;
            const matchQuery = !query ||
                p.name.toLowerCase().includes(query) ||
                p.brand.toLowerCase().includes(query);

            return matchCat && matchBrand && matchQuery;
        })
        .sort((a, b) => {
            const aLow = Number(a.stock) <= Number(a.min_stock) ? 0 : 1;
            const bLow = Number(b.stock) <= Number(b.min_stock) ? 0 : 1;
            if (aLow !== bLow) return aLow - bLow;

            const stockDiff = Number(a.stock) - Number(b.stock);
            if (stockDiff !== 0) return stockDiff;

            return Number(a.id) - Number(b.id);
        });

    document.getElementById('qc-showing-text').textContent = `แสดง ${filtered.length} รายการ`;

    const grid = document.getElementById('qc-cards-grid');
    if (filtered.length === 0) {
        const msg = products.length === 0
            ? 'ยังไม่มีรายการสินค้า กดปุ่ม "+ เพิ่มสินค้า" ด้านบนเพื่อเริ่มต้นได้เลย'
            : 'ไม่พบรายการสินค้าที่ค้นหา';
        grid.innerHTML = `<div class="col-span-full bg-white p-10 rounded-2xl border border-slate-200 text-center text-slate-400 text-sm">${msg}</div>`;
        return;
    }

    grid.innerHTML = filtered.map(p => {
        const baseStock = Number(p.stock);
        const hasPending = Object.prototype.hasOwnProperty.call(pendingChanges, p.id);
        const stockNum = hasPending ? Number(pendingChanges[p.id]) : baseStock;
        const diff = stockNum - baseStock;
        const diffText = diff > 0 ? `+${diff}` : `${diff}`;
        const minNum = Number(p.min_stock);
        const isLow = stockNum <= minNum;
        const updatedMs = p.updated_at ? new Date(p.updated_at).getTime() : 0;
        const isRecent = updatedMs > 0 && (Date.now() - updatedMs) <= 5 * 60 * 1000;
        const updatedLabel = formatUpdatedAgo(p.updated_at);

        const isDelReq = Boolean(p.delete_requested);
        const safeReason = (p.delete_reason || '').replace(/"/g, '&quot;');
        return `
        <div class="bg-white dark:bg-slate-900 rounded-2xl border ${isDelReq ? 'border-rose-400 dark:border-rose-700 bg-rose-50/30 dark:bg-rose-950/25 opacity-85' : (hasPending ? 'border-amber-400 ring-2 ring-amber-100 dark:ring-amber-900/50' : (isLow ? 'border-rose-300 dark:border-rose-800 ring-1 ring-rose-100 dark:ring-rose-950/50' : 'border-slate-200 dark:border-slate-800'))} p-4 shadow-2xs flex flex-col justify-between gap-3 transition">
            <div class="flex items-start justify-between gap-2">
                <div class="space-y-1">
                    <div class="flex flex-wrap items-center gap-1.5">
                        <span class="inline-block px-2.5 py-0.5 rounded-md text-xs font-bold bg-emerald-50 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-800/70">${p.brand}</span>
                        ${isDelReq ? `<span class="px-2 py-0.5 rounded-md text-[11px] font-bold bg-rose-600 text-white">รอลบใน Supabase</span>` : ''}
                    </div>
                    <h3 class="font-bold text-slate-900 dark:text-white text-sm sm:text-base leading-snug">${p.name}</h3>
                    ${isDelReq && p.delete_reason ? `<p class="text-[11px] text-rose-700">เหตุผล: ${safeReason}</p>` : ''}
                </div>
                <div class="flex items-center gap-1 shrink-0">
                    ${isLow && !isDelReq
                        ? `<span class="px-2.5 py-1 rounded-full text-[11px] font-bold bg-rose-100 dark:bg-rose-950/80 text-rose-700 dark:text-rose-300 whitespace-nowrap">⚠️ ใกล้หมด (≤${minNum})</span>`
                        : (!isDelReq ? `<span class="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 whitespace-nowrap">ปกติ</span>` : '')}
                    ${isDelReq
                        ? `<button onclick="cancelDeleteRequest(${p.id})" class="px-2 py-1 rounded-lg text-[11px] font-semibold bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition" title="ยกเลิกคำขอลบ">ยกเลิกขอลบ</button>`
                        : `<button onclick="requestDeleteProduct(${p.id})" class="p-1.5 rounded-lg text-slate-400 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/60 transition" title="ส่งคำขอลบไปที่ Supabase"><i data-lucide="trash-2" class="w-4 h-4"></i></button>`}
                </div>
            </div>

            <div class="space-y-2">
                <div class="flex items-center justify-between bg-slate-50 dark:bg-slate-800/80 p-2.5 rounded-xl border border-slate-200/80 dark:border-slate-700/80">
                    <span class="text-xs font-semibold text-slate-600 dark:text-slate-300 pl-1">คงเหลือ (${p.unit}):</span>
                    <div class="flex items-center gap-2">
                        <button onclick="quickStepStock(${p.id}, -1)" class="w-11 h-11 rounded-xl bg-white dark:bg-slate-900 hover:bg-rose-50 dark:hover:bg-rose-950/60 active:bg-rose-100 text-rose-600 dark:text-rose-400 border border-slate-200 dark:border-slate-700 font-bold text-lg flex items-center justify-center shadow-2xs transition">
                            -1
                        </button>
                        <input type="number" min="0" value="${stockNum}"
                            onchange="directSetStock(${p.id}, this.value)"
                            aria-label="จำนวนคงเหลือ"
                            class="w-20 h-11 text-center font-bold text-lg bg-white dark:bg-slate-900 border ${isLow ? 'border-rose-300 dark:border-rose-700 text-rose-700 dark:text-rose-300' : 'border-slate-300 dark:border-slate-600 text-slate-900 dark:text-white'} rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500">
                        <button onclick="quickStepStock(${p.id}, 1)" class="w-11 h-11 rounded-xl bg-white dark:bg-slate-900 hover:bg-emerald-50 dark:hover:bg-emerald-950/60 active:bg-emerald-100 text-emerald-600 dark:text-emerald-400 border border-slate-200 dark:border-slate-700 font-bold text-lg flex items-center justify-center shadow-2xs transition">
                            +1
                        </button>
                    </div>
                </div>

                <div class="flex items-center justify-between text-[11px] px-1">
                    <span class="${isRecent ? 'text-emerald-700 font-semibold' : 'text-slate-400'}">
                        ${isRecent ? '● ' : ''}อัปเดตล่าสุด: ${updatedLabel}
                    </span>
                    ${hasPending ? `<span class="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-bold">รอเซฟ: ${baseStock} → ${stockNum} (${diffText})</span>` : `<span class="text-slate-400">min ≤ ${minNum}</span>`}
                </div>
            </div>
        </div>`;
    }).join('');

    lucide.createIcons();
}

async function persistStockUpdate(item, previousStock, newStock) {
    const nowIso = new Date().toISOString();
    if (!isConnected || !supabaseClient) {
        item.updated_at = nowIso;
        renderQuickCheck();
        return;
    }

    try {
        const { error } = await supabaseClient
            .from('products')
            .update({
                stock: newStock,
                updated_at: nowIso
            })
            .eq('id', item.id);

        if (error) throw error;
        item.updated_at = nowIso;
        renderQuickCheck();
    } catch (err) {
        console.error('Update stock failed:', err);
        item.stock = previousStock;
        renderQuickCheck();
        showToast(`บันทึกยอดไม่สำเร็จ (คืนค่าเดิม): ${err.message || 'ตรวจสอบการเชื่อมต่อ'}`, 'error');
    }
}

function getEffectiveStock(item) {
    return Object.prototype.hasOwnProperty.call(pendingChanges, item.id)
        ? pendingChanges[item.id]
        : Number(item.stock);
}

function updatePendingBar() {
    const bar = document.getElementById('pending-bar');
    const countEl = document.getElementById('pending-count');
    const ids = Object.keys(pendingChanges);
    if (countEl) countEl.textContent = ids.length;
    if (bar) bar.classList.toggle('hidden', ids.length === 0);
}

function stageStockChange(productId, nextStock) {
    const item = products.find(p => p.id === productId);
    if (!item) return;

    const baseStock = Number(item.stock);
    if (nextStock === baseStock) {
        delete pendingChanges[productId];
    } else {
        pendingChanges[productId] = nextStock;
    }
    updatePendingBar();
    renderQuickCheck();
}

function removePendingItem(productId) {
    delete pendingChanges[productId];
    updatePendingBar();
    renderQuickCheck();
    if (Object.keys(pendingChanges).length === 0) {
        closeModal('modal-confirm-summary');
    } else {
        renderPendingSummaryList();
    }
}

function discardAllPending() {
    pendingChanges = {};
    updatePendingBar();
    renderQuickCheck();
    showToast('ล้างรายการที่รออัปเดตแล้ว', 'warning');
}

function renderPendingSummaryList() {
    const listEl = document.getElementById('pending-summary-list');
    if (!listEl) return;

    const entries = Object.entries(pendingChanges)
        .map(([id, newStock]) => {
            const item = products.find(p => String(p.id) === String(id));
            return item ? { item, oldStock: Number(item.stock), newStock: Number(newStock) } : null;
        })
        .filter(Boolean);

    if (entries.length === 0) {
        listEl.innerHTML = `<div class="text-center text-slate-400 text-xs py-6">ไม่มีรายการที่เปลี่ยนแปลง</div>`;
        return;
    }

    listEl.innerHTML = entries.map(({ item, oldStock, newStock }) => {
        const diff = newStock - oldStock;
        const diffText = diff > 0 ? `+${diff}` : `${diff}`;
        const diffClass = diff > 0 ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-rose-50 text-rose-700 border-rose-200';
        return `
        <div class="flex items-center justify-between gap-2 p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
            <div class="min-w-0">
                <p class="text-[11px] font-bold text-emerald-700">${item.brand}</p>
                <p class="text-xs font-bold text-slate-900 truncate">${item.name}</p>
                <p class="text-[11px] text-slate-500 mt-0.5">
                    ยอดเดิม: <span class="font-semibold text-slate-700">${oldStock}</span> → ยอดใหม่: <span class="font-bold text-slate-900">${newStock}</span> ${item.unit}
                </p>
            </div>
            <div class="flex items-center gap-2 shrink-0">
                <span class="px-2 py-1 rounded-lg text-xs font-bold border ${diffClass}">${diffText}</span>
                <button onclick="removePendingItem(${item.id})" class="p-1.5 rounded-lg text-slate-400 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/60 transition" title="ยกเลิกรายการนี้">
                    <i data-lucide="x" class="w-4 h-4"></i>
                </button>
            </div>
        </div>`;
    }).join('');
    lucide.createIcons();
}

function openPendingSummaryModal() {
    renderPendingSummaryList();
    openModal('modal-confirm-summary');
}

async function commitAllPendingChanges() {
    const entries = Object.entries(pendingChanges)
        .map(([id, newStock]) => {
            const item = products.find(p => String(p.id) === String(id));
            return item ? { item, oldStock: Number(item.stock), newStock: Number(newStock) } : null;
        })
        .filter(Boolean);

    if (entries.length === 0) {
        closeModal('modal-confirm-summary');
        return;
    }

    const btn = document.getElementById('btn-confirm-save-all');
    const origText = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'กำลังบันทึก...';

    const nowIso = new Date().toISOString();
    let successCount = 0;

    try {
        for (const { item, newStock } of entries) {
            if (isConnected && supabaseClient) {
                const { error } = await supabaseClient
                    .from('products')
                    .update({ stock: newStock, updated_at: nowIso })
                    .eq('id', item.id);
                if (error) throw error;
            }
            item.stock = newStock;
            item.updated_at = nowIso;
            delete pendingChanges[item.id];
            successCount++;
        }

        closeModal('modal-confirm-summary');
        updatePendingBar();
        renderQuickCheck();
        showToast(`บันทึกสต๊อกเรียบร้อย ${successCount} รายการ!`, 'success');
    } catch (err) {
        console.error('Batch update failed:', err);
        updatePendingBar();
        renderPendingSummaryList();
        renderQuickCheck();
        showToast(`บันทึกไม่ครบ: ${err.message || 'ตรวจสอบการเชื่อมต่อ'}`, 'error');
    } finally {
        btn.disabled = false;
        btn.textContent = origText;
    }
}

function quickStepStock(productId, delta) {
    const item = products.find(p => p.id === productId);
    if (!item) return;

    const currentStock = getEffectiveStock(item);
    if (currentStock + delta < 0) {
        showToast('ยอดคงเหลือไม่สามารถติดลบได้', 'warning');
        return;
    }

    stageStockChange(productId, currentStock + delta);
}

function directSetStock(productId, rawVal) {
    const item = products.find(p => p.id === productId);
    if (!item) return;

    const nextStock = Math.max(0, parseInt(rawVal, 10) || 0);
    stageStockChange(productId, nextStock);
}

// =========================================================================
// 4B. DELETE REQUEST WORKFLOW (NO HARD DELETE FROM FRONTEND)
// =========================================================================
function toggleShowDeleteRequested() {
    showDeleteRequested = !showDeleteRequested;
    const btn = document.getElementById('btn-toggle-del-req');
    if (btn) {
        btn.classList.toggle('bg-rose-600', showDeleteRequested);
        btn.classList.toggle('text-white', showDeleteRequested);
        btn.classList.toggle('bg-rose-50', !showDeleteRequested);
        btn.classList.toggle('text-rose-700', !showDeleteRequested);
    }
    renderQuickCheck();
}

function requestDeleteProduct(productId) {
    const item = products.find(p => p.id === productId);
    if (!item) return;

    document.getElementById('del-req-product-id').value = item.id;
    document.getElementById('del-req-brand').textContent = item.brand;
    document.getElementById('del-req-name').textContent = `${item.name} (คงเหลือ ${item.stock} ${item.unit})`;
    document.getElementById('del-req-reason').value = item.delete_reason || 'ใส่ข้อมูลผิด / ซ้ำ';
    openModal('modal-request-delete');
    setTimeout(() => document.getElementById('del-req-reason')?.focus(), 50);
}

async function submitDeleteRequestModal(event) {
    event.preventDefault();

    const productId = Number(document.getElementById('del-req-product-id').value);
    const item = products.find(p => Number(p.id) === productId);
    if (!item) return;

    const reasonInput = document.getElementById('del-req-reason');
    const trimmedReason = (reasonInput?.value || '').trim() || 'ไม่ระบุเหตุผล';

    const btn = document.getElementById('btn-submit-del-req');
    const origText = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'กำลังส่ง...';

    const nowIso = new Date().toISOString();
    const prevRequested = Boolean(item.delete_requested);
    const prevReason = item.delete_reason || null;

    delete pendingChanges[productId];
    updatePendingBar();

    item.delete_requested = true;
    item.delete_reason = trimmedReason;
    item.updated_at = nowIso;
    renderQuickCheck();

    if (!isConnected || !supabaseClient) {
        closeModal('modal-request-delete');
        showToast(`บันทึกคำขอลบ "${item.name}" (ออฟไลน์ชั่วคราว)`, 'warning');
        btn.disabled = false;
        btn.textContent = origText;
        return;
    }

    try {
        const { error } = await supabaseClient
            .from('products')
            .update({
                delete_requested: true,
                delete_reason: trimmedReason,
                updated_at: nowIso
            })
            .eq('id', item.id);

        if (error) throw error;
        closeModal('modal-request-delete');
        showToast(`ส่งคำขอลบ "${item.name}" ไปที่ Supabase แล้ว รอคุณกดลบเอง`, 'success');
    } catch (err) {
        console.error('Request delete error:', err);
        item.delete_requested = prevRequested;
        item.delete_reason = prevReason;
        renderQuickCheck();
        showToast(`ส่งคำขอลบไม่สำเร็จ: ${err.message || 'ตรวจสอบคอลัมน์ delete_requested'}`, 'error');
    } finally {
        btn.disabled = false;
        btn.textContent = origText;
    }
}

async function cancelDeleteRequest(productId) {
    const item = products.find(p => p.id === productId);
    if (!item) return;

    if (!window.confirm(`ยกเลิกคำขอลบ "${item.name}" ใช่ไหม?`)) return;

    const nowIso = new Date().toISOString();
    const prevRequested = Boolean(item.delete_requested);
    const prevReason = item.delete_reason || null;

    item.delete_requested = false;
    item.delete_reason = null;
    item.updated_at = nowIso;
    renderQuickCheck();

    if (!isConnected || !supabaseClient) return;

    try {
        const { error } = await supabaseClient
            .from('products')
            .update({
                delete_requested: false,
                delete_reason: null,
                updated_at: nowIso
            })
            .eq('id', item.id);

        if (error) throw error;
        showToast(`ยกเลิกคำขอลบ "${item.name}" แล้ว`, 'success');
    } catch (err) {
        console.error('Cancel delete request error:', err);
        item.delete_requested = prevRequested;
        item.delete_reason = prevReason;
        renderQuickCheck();
        showToast(`ยกเลิกไม่สำเร็จ: ${err.message || 'ตรวจสอบการเชื่อมต่อ'}`, 'error');
    }
}

// =========================================================================
// 5. BOOTSTRAP ON WINDOW LOAD
// =========================================================================
window.onload = function() {
    applyTheme(getPreferredTheme());
    initApp();
};