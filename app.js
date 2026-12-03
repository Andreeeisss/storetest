const STORAGE_KEY = "tindahan-inventory-v1";
const API_URL = "/api/state";
const DEFAULT_DEPARTMENTS = ["Snacks", "Drinks", "Pantry", "Personal care"];
const DEPARTMENT_ICONS = ["🍪", "🥤", "🥫", "🧼", "🍜", "🧺", "🍬", "🧴"];
const DEFAULT_PRODUCTS = [
  { name: "Lucky Me! Pancit Canton", department: "Snacks", sku: "SNK-001", price: 15, stock: 18, minStock: 5 },
  { name: "SkyFlakes Crackers", department: "Snacks", sku: "SNK-002", price: 8, stock: 4, minStock: 6 },
  { name: "Coca-Cola sakto", department: "Drinks", sku: "DRK-001", price: 20, stock: 12, minStock: 5 },
  { name: "Alaska Evaporada", department: "Pantry", sku: "PAN-001", price: 38, stock: 3, minStock: 5 },
  { name: "Sunsilk Sachet", department: "Personal care", sku: "PER-001", price: 7, stock: 24, minStock: 8 },
  { name: "Argentina Corned Beef", department: "Pantry", sku: "PAN-002", price: 32, stock: 9, minStock: 4 }
];

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const elements = {
  date: $("#today-date"),
  currentPage: $("#current-page"),
  productDialog: $("#product-dialog"),
  productForm: $("#product-form"),
  departmentForm: $("#department-form"),
  departmentFilter: $("#department-filter"),
  productDepartment: $("#product-department"),
  productSearch: $("#product-search"),
  lowStockFilter: $("#low-stock-filter"),
  toast: $("#toast"),
  databaseGate: $("#database-gate"),
  databaseGateTitle: $("#database-gate-title"),
  databaseGateMessage: $("#database-gate-message"),
  databaseStatus: $("#database-status"),
  databaseStatusDot: $("#database-status-dot")
};

function createId() {
  return globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function getLegacyState() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const legacyState = JSON.parse(saved);
      if (Array.isArray(legacyState.departments) && Array.isArray(legacyState.products)) {
        return { ...legacyState, sales: Array.isArray(legacyState.sales) ? legacyState.sales : [] };
      }
    }
  } catch (error) {
    console.error("Could not read the previous browser-saved inventory.", error);
  }
  return {
    departments: [...DEFAULT_DEPARTMENTS],
    products: DEFAULT_PRODUCTS.map((product) => ({ ...product, id: createId() })),
    sales: []
  };
}

let state = { departments: [], products: [], sales: [] };
let activeView = "overview";
let lowStockOnly = false;
let databaseReady = false;
let databaseSaving = false;
const cart = new Map();
let toastTimer;

function cloneState() {
  return JSON.parse(JSON.stringify(state));
}

async function putState(nextState) {
  const response = await fetch(API_URL, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(nextState)
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || `SQLite returned HTTP ${response.status}.`);
}

function showDatabaseError(error) {
  databaseReady = false;
  elements.databaseGateTitle.textContent = "SQLite database is unavailable";
  elements.databaseGateMessage.textContent = error.message || "The local database server could not be reached.";
  elements.databaseStatus.textContent = "SQLite offline";
  elements.databaseStatusDot.classList.add("offline");
  elements.databaseGate.hidden = false;
}

async function saveState(previousState) {
  databaseSaving = true;
  try {
    await putState(state);
    return true;
  } catch (error) {
    console.error("Could not save changes to SQLite.", error);
    state = previousState;
    showDatabaseError(error);
    render();
    return false;
  } finally {
    databaseSaving = false;
  }
}

async function initializeDatabase() {
  try {
    const response = await fetch(API_URL, { cache: "no-store" });
    if (!response.ok) throw new Error(`SQLite returned HTTP ${response.status}.`);
    const databaseState = await response.json();
    if (!databaseState || !Array.isArray(databaseState.departments) ||
      !Array.isArray(databaseState.products) || !Array.isArray(databaseState.sales)) {
      throw new Error("The database returned an invalid store record.");
    }

    if (databaseState.initialized) {
      state = {
        departments: databaseState.departments,
        products: databaseState.products,
        sales: databaseState.sales
      };
    } else {
      state = getLegacyState();
      await putState(state);
      localStorage.removeItem(STORAGE_KEY);
    }
    databaseReady = true;
    elements.databaseStatus.textContent = "SQLite database connected";
    elements.databaseStatusDot.classList.remove("offline");
    elements.databaseGate.hidden = true;
    render();
  } catch (error) {
    console.error("Could not connect to the local SQLite database.", error);
    showDatabaseError(new Error("Start the local server with start_server.bat, then open http://127.0.0.1:8000."));
  }
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function formatPrice(value) {
  return new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" }).format(value);
}

function departmentIcon(department) {
  const index = Math.max(0, state.departments.indexOf(department));
  return DEPARTMENT_ICONS[index % DEPARTMENT_ICONS.length];
}

function stockStatus(product) {
  if (product.stock === 0) return { text: "Out of stock", className: "badge-out" };
  if (product.stock <= product.minStock) return { text: "Running low", className: "badge-low" };
  return { text: "In stock", className: "" };
}

function showToast(message) {
  elements.toast.textContent = message;
  elements.toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => elements.toast.classList.remove("show"), 2600);
}

function renderStats() {
  const lowProducts = state.products.filter((product) => product.stock <= product.minStock);
  $("#stat-products").textContent = state.products.length;
  $("#stat-departments").textContent = state.departments.length;
  $("#stat-units").textContent = state.products.reduce((total, product) => total + product.stock, 0).toLocaleString();
  $("#stat-value").textContent = formatPrice(state.products.reduce((total, product) => total + product.stock * product.price, 0));
  $("#stat-low").textContent = lowProducts.length;
}

function renderDepartments() {
  $("#overview-departments").innerHTML = state.departments.length
    ? state.departments.map((department) => {
      const count = state.products.filter((product) => product.department === department).length;
      return `<button class="department-tile" type="button" data-department-shortcut="${escapeHtml(department)}">
        <span class="department-emoji">${departmentIcon(department)}</span>
        <span><strong>${escapeHtml(department)}</strong><small>${count} ${count === 1 ? "product" : "products"}</small></span>
      </button>`;
    }).join("")
    : '<p class="empty-note">Add a department to organize your products.</p>';

  $("#managed-departments").innerHTML = state.departments.length
    ? state.departments.map((department) => {
      const count = state.products.filter((product) => product.department === department).length;
      return `<div class="managed-department">
        <div class="department-tile-info"><span class="department-emoji">${departmentIcon(department)}</span>
          <span><strong>${escapeHtml(department)}</strong><small>${count} ${count === 1 ? "product" : "products"}</small></span>
        </div>
        <button class="department-delete" type="button" data-delete-department="${escapeHtml(department)}" aria-label="Delete ${escapeHtml(department)} department" title="${count ? "Move or delete its products first" : "Delete department"}" ${count ? "disabled" : ""}>×</button>
      </div>`;
    }).join("")
    : '<p class="empty-note">No departments yet. Add one to get started.</p>';

  const previousFilter = elements.departmentFilter.value;
  elements.departmentFilter.innerHTML = '<option value="">All departments</option>' +
    state.departments.map((department) => `<option value="${escapeHtml(department)}">${escapeHtml(department)}</option>`).join("");
  if (state.departments.includes(previousFilter)) elements.departmentFilter.value = previousFilter;

  const selectedDepartment = elements.productDepartment.value;
  elements.productDepartment.innerHTML = state.departments.map((department) =>
    `<option value="${escapeHtml(department)}">${escapeHtml(department)}</option>`).join("");
  if (state.departments.includes(selectedDepartment)) elements.productDepartment.value = selectedDepartment;
}

function renderLowStock() {
  const lowProducts = state.products.filter((product) => product.stock <= product.minStock).slice(0, 4);
  $("#low-stock-list").innerHTML = lowProducts.length
    ? lowProducts.map((product) => `<div class="stock-alert-row">
      <div class="product-summary"><span class="product-emoji">${departmentIcon(product.department)}</span>
        <span><strong>${escapeHtml(product.name)}</strong><small>${escapeHtml(product.department)}</small></span>
      </div><span class="stock-warning">${product.stock === 0 ? "Out of stock" : `${product.stock} left`}</span>
    </div>`).join("")
    : '<p class="empty-note">All stocked up. Your shelves are looking good!</p>';
}

function productTableRow(product, includeActions = false) {
  const status = stockStatus(product);
  const stockCell = includeActions
    ? `<div class="stock-control"><button type="button" data-stock-change="-1" data-id="${escapeHtml(product.id)}" aria-label="Decrease ${escapeHtml(product.name)} stock" ${product.stock === 0 ? "disabled" : ""}>−</button><strong>${product.stock}</strong><button type="button" data-stock-change="1" data-id="${escapeHtml(product.id)}" aria-label="Increase ${escapeHtml(product.name)} stock">+</button></div>`
    : product.stock;
  const actions = includeActions
    ? `<td><div class="row-actions"><button class="row-action" type="button" data-edit-product="${escapeHtml(product.id)}">Edit</button><button class="row-action delete" type="button" data-delete-product="${escapeHtml(product.id)}">Delete</button></div></td>`
    : "";
  return `<tr>
    <td><span class="table-product"><span class="product-emoji">${departmentIcon(product.department)}</span>${escapeHtml(product.name)}</span></td>
    <td>${escapeHtml(product.department)}</td><td>${formatPrice(product.price)}</td><td>${stockCell}</td>
    <td><span class="badge ${status.className}">${status.text}</span></td>${actions}
  </tr>`;
}

function renderRecentProducts() {
  const recent = [...state.products].slice(-5).reverse();
  $("#recent-products").innerHTML = recent.length
    ? recent.map((product) => productTableRow(product)).join("")
    : '<tr><td colspan="5" class="empty-note">No products yet. Add your first product to get started.</td></tr>';
}

function renderInventory() {
  const query = elements.productSearch.value.trim().toLowerCase();
  const department = elements.departmentFilter.value;
  const products = state.products.filter((product) => {
    const matchesText = !query || [product.name, product.sku, product.department].some((value) => value.toLowerCase().includes(query));
    const matchesDepartment = !department || product.department === department;
    const matchesStock = !lowStockOnly || product.stock <= product.minStock;
    return matchesText && matchesDepartment && matchesStock;
  });
  $("#inventory-products").innerHTML = products.map((product) => productTableRow(product, true)).join("");
  $("#inventory-empty").hidden = products.length > 0;
  $("#inventory-count").textContent = `Showing ${products.length} of ${state.products.length} ${state.products.length === 1 ? "product" : "products"}`;
  elements.lowStockFilter.setAttribute("aria-pressed", String(lowStockOnly));
}

function saleTotal() {
  return [...cart.entries()].reduce((total, [id, quantity]) => {
    const product = state.products.find((item) => item.id === id);
    return total + (product ? product.price * quantity : 0);
  }, 0);
}

function renderCart() {
  for (const [id, quantity] of cart) {
    const product = state.products.find((item) => item.id === id);
    if (!product || product.stock < quantity) cart.delete(id);
  }

  const entries = [...cart.entries()].map(([id, quantity]) => ({
    product: state.products.find((item) => item.id === id),
    quantity
  })).filter((entry) => entry.product);
  $("#cart-count").textContent = entries.reduce((count, entry) => count + entry.quantity, 0);
  $("#cart-empty").hidden = entries.length > 0;
  $("#cart-table").hidden = entries.length === 0;
  $("#cart-items").innerHTML = entries.map(({ product, quantity }) => `
    <tr>
      <td><span class="cart-product-name">${escapeHtml(product.name)}</span><small>${formatPrice(product.price)} each</small></td>
      <td><div class="stock-control">
        <button type="button" data-cart-change="-1" data-id="${escapeHtml(product.id)}" aria-label="Decrease ${escapeHtml(product.name)} quantity">−</button>
        <strong>${quantity}</strong>
        <button type="button" data-cart-change="1" data-id="${escapeHtml(product.id)}" aria-label="Increase ${escapeHtml(product.name)} quantity" ${quantity >= product.stock ? "disabled" : ""}>+</button>
      </div></td>
      <td>${formatPrice(product.price * quantity)}</td>
      <td><button class="cart-remove" type="button" data-cart-remove="${escapeHtml(product.id)}" aria-label="Remove ${escapeHtml(product.name)} from sale">×</button></td>
    </tr>`).join("");

  const total = saleTotal();
  const paid = Number($("#amount-paid").value);
  const hasPayment = $("#amount-paid").value !== "" && Number.isFinite(paid);
  const hasEnoughPayment = hasPayment && paid >= total;
  $("#sale-total").textContent = formatPrice(total);
  $("#sale-balance-label").textContent = hasEnoughPayment ? "Change" : "Still due";
  $("#sale-change").textContent = formatPrice(hasEnoughPayment ? paid - total : Math.max(0, total - (hasPayment ? paid : 0)));
  $("#complete-sale").disabled = entries.length === 0 || !hasEnoughPayment;
}

function renderReceipt(sale) {
  const panel = $("#latest-receipt-panel");
  if (!sale) {
    panel.hidden = true;
    return;
  }
  const saleDate = new Date(sale.timestamp);
  const formattedDate = new Intl.DateTimeFormat("en-PH", {
    dateStyle: "medium", timeStyle: "short"
  }).format(saleDate);
  $("#receipt-content").innerHTML = `
    <div class="receipt-header">
      <strong>tindahan</strong><span>SARI-SARI STORE</span>
      <p>Salamat sa inyong pagbili!</p>
    </div>
    <div class="receipt-meta"><span>Receipt: ${escapeHtml(sale.orderNumber)}</span><span>${escapeHtml(formattedDate)}</span></div>
    <div class="receipt-customer">Customer: ${escapeHtml(sale.customer || "Walk-in customer")}</div>
    <table class="receipt-items"><thead><tr><th>ITEM</th><th>QTY</th><th>AMOUNT</th></tr></thead>
      <tbody>${sale.items.map((item) => `<tr><td>${escapeHtml(item.name)}<small>${formatPrice(item.unitPrice)} each</small></td><td>${item.quantity}</td><td>${formatPrice(item.lineTotal)}</td></tr>`).join("")}</tbody>
    </table>
    <div class="receipt-totals"><div><span>Total</span><strong>${formatPrice(sale.total)}</strong></div>
      <div><span>Cash</span><span>${formatPrice(sale.cashReceived)}</span></div>
      <div><span>Change</span><span>${formatPrice(sale.change)}</span></div>
    </div>
    <p class="receipt-thanks">Thank you! Please come again.</p>`;
  panel.hidden = false;
}

function renderSales() {
  const selectedProduct = $("#sale-product").value;
  const availableProducts = state.products.filter((product) => product.stock > 0);
  $("#sale-product").innerHTML = availableProducts.length
    ? availableProducts.map((product) => `<option value="${escapeHtml(product.id)}">${escapeHtml(product.name)} · ${formatPrice(product.price)} · ${product.stock} in stock</option>`).join("")
    : '<option value="">No products in stock</option>';
  if (availableProducts.some((product) => product.id === selectedProduct)) {
    $("#sale-product").value = selectedProduct;
  }
  $("#sale-product").disabled = availableProducts.length === 0;
  $("#sale-hint").textContent = availableProducts.length
    ? "Only in-stock products can be added."
    : "There are no products in stock to sell.";
  $("#sale-product-form button[type='submit']").disabled = availableProducts.length === 0;
  renderCart();
  renderReceipt(state.sales[0]);
}

function render() {
  renderStats();
  renderDepartments();
  renderLowStock();
  renderRecentProducts();
  renderInventory();
  renderSales();
}

function navigate(view) {
  if (!["overview", "inventory", "sales", "departments"].includes(view)) return;
  activeView = view;
  $$(".view").forEach((section) => {
    const isActive = section.id === `${view}-view`;
    section.hidden = !isActive;
    section.classList.toggle("active", isActive);
  });
  $$(".nav-link").forEach((button) => button.classList.toggle("active", button.dataset.view === view));
  elements.currentPage.textContent = view[0].toUpperCase() + view.slice(1);
}

function openProductDialog(product = null) {
  renderDepartments();
  elements.productForm.reset();
  elements.productForm.elements.id.value = product?.id || "";
  $("#product-dialog-title").textContent = product ? "Edit product" : "Add a product";
  $("#product-name").value = product?.name || "";
  $("#product-department").value = product?.department || state.departments[0] || "";
  $("#product-sku").value = product?.sku || "";
  $("#product-price").value = product?.price ?? "";
  $("#product-stock").value = product?.stock ?? "";
  $("#product-min-stock").value = product?.minStock ?? 5;
  $("#product-form button[type='submit']").textContent = product ? "Save changes" : "Save product";
  elements.productDialog.showModal();
  $("#product-name").focus();
}

function bindEvents() {
  document.addEventListener("click", async (event) => {
    if (!databaseReady || databaseSaving) return;
    const button = event.target.closest("button");
    if (!button) return;

    if (button.hasAttribute("data-open-product")) {
      if (state.departments.length === 0) {
        navigate("departments");
        showToast("Add a department before creating a product.");
      } else {
        openProductDialog();
      }
      return;
    }
    if (button.hasAttribute("data-close-dialog")) {
      elements.productDialog.close();
      return;
    }
    if (button.dataset.view) {
      navigate(button.dataset.view);
      if (button.hasAttribute("data-filter-low")) {
        lowStockOnly = true;
        renderInventory();
      }
      return;
    }
    if (button.dataset.departmentShortcut) {
      elements.departmentFilter.value = button.dataset.departmentShortcut;
      navigate("inventory");
      renderInventory();
      return;
    }
    if (button.dataset.stockChange) {
      const product = state.products.find((item) => item.id === button.dataset.id);
      if (!product) return;
      const previousState = cloneState();
      product.stock = Math.max(0, product.stock + Number(button.dataset.stockChange));
      if (!await saveState(previousState)) return;
      render();
      return;
    }
    if (button.dataset.cartChange) {
      const product = state.products.find((item) => item.id === button.dataset.id);
      if (!product) return;
      const quantity = (cart.get(product.id) || 0) + Number(button.dataset.cartChange);
      if (quantity <= 0) cart.delete(product.id);
      else if (quantity <= product.stock) cart.set(product.id, quantity);
      else showToast(`Only ${product.stock} ${product.name} available.`);
      renderSales();
      return;
    }
    if (button.dataset.cartRemove) {
      cart.delete(button.dataset.cartRemove);
      renderSales();
      return;
    }
    if (button.id === "clear-cart") {
      cart.clear();
      $("#amount-paid").value = "";
      renderSales();
      return;
    }
    if (button.id === "complete-sale") {
      await completeSale();
      return;
    }
    if (button.id === "print-receipt") {
      window.print();
      return;
    }
    if (button.dataset.editProduct) {
      const product = state.products.find((item) => item.id === button.dataset.editProduct);
      if (product) openProductDialog(product);
      return;
    }
    if (button.dataset.deleteProduct) {
      const product = state.products.find((item) => item.id === button.dataset.deleteProduct);
      if (!product || !window.confirm(`Delete "${product.name}" from your inventory?`)) return;
      const previousState = cloneState();
      state.products = state.products.filter((item) => item.id !== product.id);
      if (!await saveState(previousState)) return;
      render();
      showToast("Product deleted.");
      return;
    }
    if (button.dataset.deleteDepartment) {
      const department = button.dataset.deleteDepartment;
      if (state.products.some((product) => product.department === department)) {
        showToast("Move or delete this department's products first.");
        return;
      }
      const previousState = cloneState();
      state.departments = state.departments.filter((item) => item !== department);
      if (!await saveState(previousState)) return;
      render();
      showToast("Department deleted.");
    }
  });

  elements.productForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!databaseReady || databaseSaving) return;
    const formData = new FormData(elements.productForm);
    const name = String(formData.get("name")).trim();
    const department = String(formData.get("department"));
    const price = Number(formData.get("price"));
    const stock = Number(formData.get("stock"));
    const minStock = Number(formData.get("minStock"));
    if (!name || !state.departments.includes(department) || !Number.isFinite(price) || price < 0 ||
      !Number.isInteger(stock) || stock < 0 || !Number.isInteger(minStock) || minStock < 0) {
      showToast("Check the product details and try again.");
      return;
    }
    const id = String(formData.get("id"));
    const existing = state.products.find((product) => product.id === id);
    const previousState = cloneState();
    const product = {
      id: existing?.id || createId(),
      name,
      department,
      sku: String(formData.get("sku")).trim(),
      price,
      stock,
      minStock
    };
    if (existing) {
      state.products = state.products.map((item) => item.id === id ? product : item);
    } else {
      state.products.push(product);
    }
    if (!await saveState(previousState)) return;
    elements.productDialog.close();
    render();
    showToast(existing ? "Product updated." : "Product added to your store.");
  });

  elements.departmentForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!databaseReady || databaseSaving) return;
    const input = $("#department-name");
    const name = input.value.trim();
    if (!name) return;
    if (state.departments.some((department) => department.toLowerCase() === name.toLowerCase())) {
      showToast("That department already exists.");
      input.focus();
      return;
    }
    const previousState = cloneState();
    state.departments.push(name);
    if (!await saveState(previousState)) return;
    render();
    elements.departmentForm.reset();
    showToast("Department added.");
  });

  $("#sale-product-form").addEventListener("submit", (event) => {
    event.preventDefault();
    if (!databaseReady || databaseSaving) return;
    const product = state.products.find((item) => item.id === $("#sale-product").value);
    const quantity = Number($("#sale-quantity").value);
    if (!product || !Number.isInteger(quantity) || quantity < 1) {
      showToast("Choose an in-stock product and a valid quantity.");
      return;
    }
    const newQuantity = (cart.get(product.id) || 0) + quantity;
    if (newQuantity > product.stock) {
      showToast(`Only ${product.stock} ${product.name} available.`);
      return;
    }
    cart.set(product.id, newQuantity);
    $("#sale-quantity").value = "1";
    renderSales();
  });

  $("#amount-paid").addEventListener("input", renderCart);
  elements.productSearch.addEventListener("input", renderInventory);
  elements.departmentFilter.addEventListener("change", renderInventory);
  elements.lowStockFilter.addEventListener("click", () => {
    if (!databaseReady || databaseSaving) return;
    lowStockOnly = !lowStockOnly;
    renderInventory();
  });
  elements.productDialog.addEventListener("click", (event) => {
    if (event.target === elements.productDialog) elements.productDialog.close();
  });
}

async function completeSale() {
  if (!databaseReady || databaseSaving) return;
  const total = saleTotal();
  const cashReceived = Number($("#amount-paid").value);
  if (cart.size === 0 || !Number.isFinite(cashReceived) || cashReceived < total) {
    showToast("Enter enough cash to complete this sale.");
    return;
  }
  for (const [id, quantity] of cart) {
    const product = state.products.find((item) => item.id === id);
    if (!product || quantity > product.stock) {
      showToast("Stock changed. Please review the sale items.");
      render();
      return;
    }
  }

  const timestamp = new Date();
  const previousState = cloneState();
  const sale = {
    id: createId(),
    orderNumber: `S-${timestamp.getTime()}`,
    timestamp: timestamp.toISOString(),
    customer: $("#customer-name").value.trim(),
    items: [...cart.entries()].map(([id, quantity]) => {
      const product = state.products.find((item) => item.id === id);
      return {
        id: product.id,
        name: product.name,
        sku: product.sku,
        quantity,
        unitPrice: product.price,
        lineTotal: product.price * quantity
      };
    }),
    total,
    cashReceived,
    change: cashReceived - total
  };
  for (const [id, quantity] of cart) {
    const product = state.products.find((item) => item.id === id);
    product.stock -= quantity;
  }
  state.sales.unshift(sale);
  if (!await saveState(previousState)) return;
  cart.clear();
  $("#customer-name").value = "";
  $("#amount-paid").value = "";
  render();
  showToast("Sale complete. Receipt is ready to print.");
}

elements.date.textContent = new Intl.DateTimeFormat("en-PH", { weekday: "short", month: "short", day: "numeric" }).format(new Date());
bindEvents();
initializeDatabase();
