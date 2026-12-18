// =========================================================================
// 1. STATE & SUPABASE CLIENT INITIALIZATION
// =========================================================================
let supabaseClient = null;
let realtimeChannel = null;
let isConnected = false;
let products = [];
let qcCategory = 'ALL';

function updateConnectionBadge(connected, labelDesktop, labelMobile) {
    isConnected = connected;
    const badge = document.getElementById('db-status-badge');
    const dot = document.getElementById('db-status-dot');
    const txtDesktop = document.getElementById('db-status-text');
    const txtMobile = document.getElementById('db-status-text-mobile');
    const refreshBtn = document.getElementById('btn-refresh-db');

    if (connected) {
        badge.className = 'px-2.5 py-1.5 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-[11px] sm:text-xs font-semibold flex items-center gap-1.5';
        dot.textContent = '🟢';
        txtDesktop.textContent = labelDesktop || 'เชื่อมต่อ Supabase แล้ว';
        txtMobile.textContent = labelMobile || 'ออนไลน์';
        refreshBtn.classList.remove('hidden');
    } else {
        badge.className = 'px-2.5 py-1.5 bg-amber-50 border border-amber-200 text-amber-800 rounded-xl text-[11px] sm:text-xs font-semibold flex items-center gap-1.5';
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
                if (idx !== -1 && products[idx].stock !== payload.new.stock) {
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
function openAddProductModal() {
    document.getElementById('form-add-product').reset();
    if (qcCategory !== 'ALL' && qcCategory !== 'LOW_ONLY') {
        document.getElementById('add-category').value = qcCategory;
    }
    openModal('modal-add-product');
}

async function submitAddProduct(event) {
    event.preventDefault();

    const btn = document.getElementById('btn-submit-add-product');
    const origText = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'กำลังบันทึก...';

    const newItem = {
        category: document.getElementById('add-category').value,
        brand: document.getElementById('add-brand').value.trim(),
        name: document.getElementById('add-name').value.trim(),
        unit: document.getElementById('add-unit').value.trim(),
        stock: Math.max(0, parseInt(document.getElementById('add-stock').value, 10) || 0),
        min_stock: Math.max(0, parseInt(document.getElementById('add-min-stock').value, 10) || 0),
        barcode: document.getElementById('add-barcode').value.trim() || null,
        cost_price: parseFloat(document.getElementById('add-cost').value) || null,
        updated_at: new Date().toISOString()
    };

    try {
        if (isConnected && supabaseClient) {
            const { data, error } = await supabaseClient
                .from('products')
                .insert([newItem])
                .select()
                .single();

            if (error) throw error;
            products.push(data);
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
    document.querySelectorAll('.cat-pill').forEach(btn => {
        btn.classList.remove('bg-slate-800', 'text-white');
        if (btn.id === 'cat-pill-LOW_ONLY') {
            btn.classList.add('bg-rose-50', 'text-rose-700');
        } else {
            btn.classList.add('bg-slate-100', 'text-slate-700');
        }
    });
    const activePill = document.getElementById(`cat-pill-${cat}`);
    if (activePill) {
        activePill.classList.remove('bg-slate-100', 'text-slate-700', 'bg-rose-50', 'text-rose-700');
        activePill.classList.add('bg-slate-800', 'text-white');
    }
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

    const lowStockList = products.filter(p => Number(p.stock) <= Number(p.min_stock));
    const hasLowStock = lowStockList.length > 0;

    document.getElementById('pill-all-count').textContent = products.length;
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

    const filtered = products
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
        const stockNum = Number(p.stock);
        const minNum = Number(p.min_stock);
        const isLow = stockNum <= minNum;

        return `
        <div class="bg-white rounded-2xl border ${isLow ? 'border-rose-300 ring-1 ring-rose-100' : 'border-slate-200'} p-4 shadow-2xs flex flex-col justify-between gap-3 transition">
            <div class="flex items-start justify-between gap-2">
                <div class="space-y-1">
                    <span class="inline-block px-2.5 py-0.5 rounded-md text-xs font-bold bg-emerald-50 text-emerald-800 border border-emerald-200/70">${p.brand}</span>
                    <h3 class="font-bold text-slate-900 text-sm sm:text-base leading-snug">${p.name}</h3>
                </div>
                <div class="shrink-0">
                    ${isLow
                        ? `<span class="px-2.5 py-1 rounded-full text-[11px] font-bold bg-rose-100 text-rose-700 whitespace-nowrap">⚠️ ใกล้หมด (≤${minNum})</span>`
                        : `<span class="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-600 whitespace-nowrap">ปกติ</span>`}
                </div>
            </div>

            <div class="flex items-center justify-between bg-slate-50 p-2.5 rounded-xl border border-slate-200/80">
                <span class="text-xs font-semibold text-slate-600 pl-1">คงเหลือ (${p.unit}):</span>
                <div class="flex items-center gap-2">
                    <button onclick="quickStepStock(${p.id}, -1)" class="w-11 h-11 rounded-xl bg-white hover:bg-rose-50 active:bg-rose-100 text-rose-600 border border-slate-200 font-bold text-lg flex items-center justify-center shadow-2xs transition">
                        -1
                    </button>
                    <input type="number" min="0" value="${stockNum}"
                        onchange="directSetStock(${p.id}, this.value)"
                        aria-label="จำนวนคงเหลือ"
                        class="w-20 h-11 text-center font-bold text-lg bg-white border ${isLow ? 'border-rose-300 text-rose-700' : 'border-slate-300 text-slate-900'} rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500">
                    <button onclick="quickStepStock(${p.id}, 1)" class="w-11 h-11 rounded-xl bg-white hover:bg-emerald-50 active:bg-emerald-100 text-emerald-600 border border-slate-200 font-bold text-lg flex items-center justify-center shadow-2xs transition">
                        +1
                    </button>
                </div>
            </div>
        </div>`;
    }).join('');

    lucide.createIcons();
}

async function persistStockUpdate(item, previousStock, newStock) {
    if (!isConnected || !supabaseClient) return;

    try {
        const { error } = await supabaseClient
            .from('products')
            .update({
                stock: newStock,
                updated_at: new Date().toISOString()
            })
            .eq('id', item.id);

        if (error) throw error;
    } catch (err) {
        console.error('Update stock failed:', err);
        item.stock = previousStock;
        renderQuickCheck();
        showToast(`บันทึกยอดไม่สำเร็จ (คืนค่าเดิม): ${err.message || 'ตรวจสอบการเชื่อมต่อ'}`, 'error');
    }
}

async function quickStepStock(productId, delta) {
    const item = products.find(p => p.id === productId);
    if (!item) return;

    const prevStock = Number(item.stock);
    if (prevStock + delta < 0) {
        showToast('ยอดคงเหลือไม่สามารถติดลบได้', 'warning');
        return;
    }

    const nextStock = prevStock + delta;
    item.stock = nextStock;
    renderQuickCheck();

    await persistStockUpdate(item, prevStock, nextStock);
}

async function directSetStock(productId, rawVal) {
    const item = products.find(p => p.id === productId);
    if (!item) return;

    const prevStock = Number(item.stock);
    const nextStock = Math.max(0, parseInt(rawVal, 10) || 0);
    if (nextStock === prevStock) {
        renderQuickCheck();
        return;
    }

    item.stock = nextStock;
    renderQuickCheck();
    showToast(`อัปเดตยอด "${item.name}" เป็น ${nextStock} ${item.unit}`, 'success');

    await persistStockUpdate(item, prevStock, nextStock);
}

// =========================================================================
// 5. BOOTSTRAP ON WINDOW LOAD
// =========================================================================
window.onload = function() {
    lucide.createIcons();
    initApp();
};
