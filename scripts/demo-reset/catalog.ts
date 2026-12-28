// 主数据目录：员工、服务、商品（含规格/批次）、笼位、套餐类型
import { addDays, genId, genNo, randInt, chance, pick } from "./common";
import { catalog, type Cage, type PkgType, type Prod, type Sku, type Staff, type Svc, add } from "./state";

export function buildCatalog(now: Date) {
  buildStaff();
  buildServices();
  buildProducts(now);
  buildCages();
  buildPkgTypes();
}

// ============ 员工 ============
function buildStaff() {
  const defs: Array<[string, string, Date, number, boolean, Date | null]> = [
    ["陈晓", "美容师", new Date(2025, 0, 5), 4500, true, null],
    ["林悦", "洗护助理", new Date(2025, 2, 15), 3800, true, null],
    ["王皓", "美容师", new Date(2025, 5, 1), 4600, true, null],
    ["苏晴", "店长", new Date(2025, 0, 10), 6200, true, null],
    ["周锐", "医疗助理", new Date(2026, 1, 20), 5000, true, null],
    ["何静", "洗护助理", new Date(2025, 3, 10), 3800, false, new Date(2026, 7, 31)],
  ];
  for (const [name, position, hireDate, baseSalary, active, left] of defs) {
    const staff: Staff = {
      id: genId("stf"),
      name,
      hireDate,
      baseSalary,
      active,
      activeUntil: left,
    };
    catalog.staffs.push(staff);
    add("staff", {
      id: staff.id,
      name,
      phone: `138${String(randInt(10000000, 99999999))}`,
      position,
      hireDate,
      baseSalary,
      active,
      // 离职走正式字段（leaveDate / leaveReason），不再把「离职」写进备注
      note: null,
      leaveDate: left,
      leaveReason: left ? "其他" : null,
      createdAt: hireDate,
    });
  }
}

export function staffAvailableAt(d: Date): Staff[] {
  return catalog.staffs.filter(
    (s) => s.hireDate <= d && (s.activeUntil === null || d <= s.activeUntil)
  );
}

// ============ 服务 ============
function buildServices() {
  const dyeOffSale = new Date(2026, 5, 30); // 染色造型 2026-07 起停售
  const defs: Array<[string, Array<[string, number, number, "PERCENT" | "FIXED", number | null, number | null]>]> = [
    ["洗护", [
      ["基础洗浴·小型犬", 80, 60, "PERCENT", 30, null],
      ["基础洗浴·中型犬", 120, 75, "PERCENT", 30, null],
      ["基础洗浴·大型犬", 180, 90, "PERCENT", 30, null],
      ["猫咪洗护", 100, 60, "PERCENT", 30, null],
      ["药浴SPA", 220, 60, "PERCENT", 25, null],
    ]],
    ["美容", [
      ["造型修剪·小型犬", 150, 90, "PERCENT", 30, null],
      ["造型修剪·中型犬", 220, 105, "PERCENT", 30, null],
      ["指甲修剪", 30, 15, "FIXED", null, 5],
      ["耳道清洁", 25, 10, "FIXED", null, 3],
      ["染色造型", 260, 120, "PERCENT", 28, null],
    ]],
    ["医疗", [
      ["体外驱虫", 60, 20, "PERCENT", 20, null],
      ["体内驱虫", 40, 15, "PERCENT", 20, null],
      ["健康体检", 200, 30, "PERCENT", 20, null],
      ["疫苗注射（进口）", 120, 15, "PERCENT", 10, null],
      ["皮肤检测", 150, 30, "PERCENT", 15, null],
    ]],
  ];
  let catOrder = 1;
  for (const [catName, svcs] of defs) {
    const catId = genId("svc_cat");
    add("serviceCategory", { id: catId, name: catName, sortOrder: catOrder++ });
    for (const [name, price, dur, ct, rate, fixed] of svcs) {
      const offSale = name === "染色造型" ? dyeOffSale : null;
      const svc: Svc = {
        id: genId("svc"),
        name,
        price,
        categoryId: catId,
        commissionType: ct,
        commissionRate: rate,
        commissionFixed: fixed,
        durationMin: dur,
        offSaleAfter: offSale,
      };
      catalog.services.push(svc);
      add("service", {
        id: svc.id,
        categoryId: catId,
        name,
        standardPrice: price,
        durationMin: dur,
        commissionType: ct,
        commissionRate: rate,
        commissionFixed: fixed,
        status: offSale ? "OFF_SALE" : "ON_SALE",
      });
    }
  }
}

// ============ 商品 ============
let barcodeSeq = 50001;
function nextBarcode(): string {
  return `69${String(barcodeSeq++).padStart(11, "0")}`;
}
function buildProducts(now: Date) {
  const brandIds: Record<string, string> = {};
  for (const b of ["萌宠优选", "爱宠堂", "汪汪队", "皇家精选", "猫界严选"]) {
    const id = genId("brd");
    brandIds[b] = id;
    add("brand", { id, name: b, createdAt: new Date(2025, 0, 3) });
  }
  const supplierIds: Record<string, string> = {};
  for (const s of ["华南宠品供应链", "京宠贸易", "本地经销商·陈记"]) {
    const id = genId("sup");
    supplierIds[s] = id;
    add("supplier", {
      id,
      name: s,
      contact: pick(["陈经理", "刘经理", "赵经理"]),
      phone: `137${String(randInt(10000000, 99999999))}`,
      createdAt: new Date(2025, 0, 3),
    });
  }

  type Def = {
    cat: string;
    name: string;
    brand: string;
    supplier: string;
    spec: string | null;
    cost: number;
    retail: number;
    tracked?: boolean;
    skus?: Array<[string, number, number]>;
    popularity: number;
  };
  const defs: Def[] = [
    { cat: "主粮", name: "全价成猫粮", brand: "猫界严选", supplier: "京宠贸易", spec: null, cost: 0, retail: 0, skus: [["1.8kg", 68, 99], ["7.5kg", 210, 299]], popularity: 6 },
    { cat: "主粮", name: "小型犬粮", brand: "爱宠堂", supplier: "京宠贸易", spec: "2kg", cost: 55, retail: 89, tracked: true, popularity: 8 },
    { cat: "主粮", name: "大型犬粮", brand: "汪汪队", supplier: "华南宠品供应链", spec: "10kg", cost: 210, retail: 328, tracked: true, popularity: 3 },
    { cat: "主粮", name: "幼猫粮", brand: "皇家精选", supplier: "京宠贸易", spec: "1.2kg", cost: 62, retail: 95, tracked: true, popularity: 4 },
    { cat: "零食", name: "鸡肉冻干", brand: "萌宠优选", supplier: "华南宠品供应链", spec: "100g", cost: 22, retail: 39, tracked: true, popularity: 9 },
    { cat: "零食", name: "磨牙棒", brand: "汪汪队", supplier: "华南宠品供应链", spec: "10根装", cost: 12, retail: 25, tracked: true, popularity: 7 },
    { cat: "零食", name: "猫条", brand: "猫界严选", supplier: "京宠贸易", spec: "5支装", cost: 9, retail: 18, tracked: true, popularity: 8 },
    { cat: "零食", name: "冻干鹌鹑", brand: "萌宠优选", supplier: "华南宠品供应链", spec: "50g", cost: 15, retail: 28, tracked: true, popularity: 3 },
    { cat: "用品", name: "狗狗牵引绳", brand: "汪汪队", supplier: "本地经销商·陈记", spec: "1.2m", cost: 18, retail: 45, popularity: 5 },
    { cat: "用品", name: "豆腐猫砂", brand: "猫界严选", supplier: "京宠贸易", spec: null, cost: 0, retail: 0, skus: [["6L", 16, 32], ["20L", 42, 78]], popularity: 9 },
    { cat: "用品", name: "宠物窝垫", brand: "萌宠优选", supplier: "华南宠品供应链", spec: "M码", cost: 45, retail: 98, popularity: 2 },
    { cat: "用品", name: "洗澡香波", brand: "爱宠堂", supplier: "本地经销商·陈记", spec: "500ml", cost: 20, retail: 58, popularity: 4 },
    { cat: "药品保健", name: "犬心保驱虫", brand: "皇家精选", supplier: "京宠贸易", spec: "6粒装", cost: 35, retail: 68, tracked: true, popularity: 6 },
    { cat: "药品保健", name: "体内驱虫片", brand: "爱宠堂", supplier: "京宠贸易", spec: "单粒", cost: 12, retail: 30, tracked: true, popularity: 5 },
    { cat: "药品保健", name: "宠物益生菌粉", brand: "萌宠优选", supplier: "华南宠品供应链", spec: "30袋", cost: 25, retail: 55, tracked: true, popularity: 5 },
  ];

  let catOrder = 1;
  const catIds: Record<string, string> = {};
  for (const c of ["主粮", "零食", "用品", "药品保健"]) {
    const id = genId("prod_cat");
    catIds[c] = id;
    add("productCategory", { id, name: c, sortOrder: catOrder++ });
  }

  for (const d of defs) {
    const p: Prod = {
      id: genId("prod"),
      name: d.name,
      categoryId: catIds[d.cat]!,
      brandId: brandIds[d.brand]!,
      supplierId: supplierIds[d.supplier]!,
      spec: d.skus ? null : d.spec,
      costPrice: d.skus ? (d.skus[0] as [string, number, number])[1] : d.cost,
      retailPrice: d.skus ? (d.skus[0] as [string, number, number])[2] : d.retail,
      stock: 0,
      batchTracked: !!d.tracked,
      batches: [],
      skus: [],
      popularity: d.popularity,
    };
    if (d.skus) {
      for (const [name, cost, retail] of d.skus) {
        const sku: Sku = {
          id: genId("sku"),
          productId: p.id,
          name,
          costPrice: cost,
          retailPrice: retail,
          stock: 0,
          barcode: nextBarcode(),
        };
        p.skus.push(sku);
        add("productSku", {
          id: sku.id,
          productId: p.id,
          name,
          barcode: sku.barcode,
          costPrice: cost,
          retailPrice: retail,
          stock: 0,
          status: "ON_SALE",
          sortOrder: p.skus.length,
        });
      }
    } else {
      p.batches = []; // 批次在补货时创建
    }
    catalog.products.push(p);
    add("product", {
      id: p.id,
      categoryId: p.categoryId,
      name: d.name,
      brandId: p.brandId,
      supplierId: p.supplierId,
      spec: p.spec,
      barcode: p.skus.length > 0 ? null : nextBarcode(),
      costPrice: p.costPrice,
      retailPrice: p.retailPrice,
      stock: 0,
      warningThreshold: 10,
      status: "ON_SALE",
      productionDate: null,
      expiryDate: null,
      createdAt: new Date(2025, 0, 3),
    });
  }
}

// ============ 笼位 ============
function buildCages() {
  const defs: Array<[string, Cage["size"]]> = [
    ...["A-01", "A-02", "A-03", "A-04", "A-05"].map((c) => [c, "SMALL"] as [string, Cage["size"]]),
    ...["B-01", "B-02", "B-03", "B-04"].map((c) => [c, "MEDIUM"] as [string, Cage["size"]]),
    ...["C-01", "C-02", "C-03"].map((c) => [c, "LARGE"] as [string, Cage["size"]]),
  ];
  for (const [code, size] of defs) {
    const cage: Cage = { id: genId("cage"), code, size };
    catalog.cages.push(cage);
    add("cage", {
      id: cage.id,
      code,
      size,
      status: "FREE",
      dailyRate: size === "SMALL" ? 58 : size === "MEDIUM" ? 68 : 88,
      createdAt: new Date(2025, 0, 2),
    });
  }
}

// ============ 套餐类型 ============
function svcByName(name: string): Svc {
  const s = catalog.services.find((x) => x.name === name);
  if (!s) throw new Error(`服务不存在：${name}`);
  return s;
}
function prodByName(name: string): Prod {
  const p = catalog.products.find((x) => x.name === name);
  if (!p) throw new Error(`商品不存在：${name}`);
  return p;
}
function buildPkgTypes() {
  const monthlyOffSale = new Date(2026, 2, 28);
  const defs: Array<[PkgType["kind"], string, number, number, PkgType["items"], Date | null]> = [
    ["COUNT", "洗澡 10 次卡", 680, 6, [{ kind: "SERVICE", serviceId: svcByName("基础洗浴·小型犬").id, quantity: 10 }], null],
    ["COUNT", "洗澡 20 次卡", 1280, 12, [{ kind: "SERVICE", serviceId: svcByName("基础洗浴·小型犬").id, quantity: 20 }], null],
    ["COUNT", "美容尊享卡", 1980, 12, [
      { kind: "SERVICE", serviceId: svcByName("造型修剪·小型犬").id, quantity: 10 },
      { kind: "SERVICE", serviceId: svcByName("指甲修剪").id, quantity: 10 },
    ], null],
    ["COMBO", "新宠到家礼包", 158, 12, [
      { kind: "SERVICE", serviceId: svcByName("基础洗浴·小型犬").id, quantity: 1 },
      { kind: "SERVICE", serviceId: svcByName("体外驱虫").id, quantity: 1 },
      { kind: "PRODUCT", productId: prodByName("鸡肉冻干").id, quantity: 2 },
    ], null],
    ["COUNT", "洗护月度卡", 398, 3, [{ kind: "SERVICE", serviceId: svcByName("基础洗浴·小型犬").id, quantity: 4 }], monthlyOffSale],
  ];
  for (const [kind, name, price, validMonths, items, offSaleAfter] of defs) {
    const pt: PkgType = { id: genId("pt"), kind, name, price, validMonths, offSaleAfter, items };
    catalog.pkgTypes.push(pt);
    add("packageType", {
      id: pt.id,
      kind,
      name,
      price,
      validMonths,
      status: offSaleAfter ? "OFF_SALE" : "ON_SALE",
      createdAt: new Date(2025, 0, 15),
    });
    for (const item of items) {
      add("packageItem", {
        id: genId("pti"),
        packageTypeId: pt.id,
        kind: item.kind,
        serviceId: item.serviceId ?? null,
        productId: item.productId ?? null,
        quantity: item.quantity,
      });
    }
  }
}

// ============ 商品补货（模拟中调用）============
export function purchaseIn(
  p: Prod,
  skuId: string | null,
  qty: number,
  d: Date,
  batchNo: string | null,
  expiryDate: Date | null
) {
  if (skuId) {
    const sku = p.skus.find((s) => s.id === skuId);
    if (sku) sku.stock += qty;
  } else {
    p.stock += qty;
  }
  let batchId: string | null = null;
  if (p.batchTracked && !skuId) {
    const id = genId("batch");
    batchId = id;
    const bn = batchNo ?? `B${genNo("B", d).slice(1)}`;
    p.batches.push({
      id,
      batchNo: bn,
      quantity: qty,
      productionDate: addDays(d, -randInt(3, 20)),
      expiryDate: expiryDate ?? addDays(d, randInt(240, 540)),
    });
    add("productBatch", {
      id,
      productId: p.id,
      batchNo: bn,
      quantity: qty, // 先按入库量写，结束时统一刷新为剩余量
      productionDate: addDays(d, -randInt(3, 20)),
      expiryDate: expiryDate ?? addDays(d, randInt(240, 540)),
      createdAt: d,
    });
  }
  add("stockLog", {
    id: genId("slg"),
    productId: p.id,
    skuId,
    type: "PURCHASE_IN",
    quantity: qty,
    balanceAfter: skuId ? p.skus.find((s) => s.id === skuId)!.stock : p.stock,
    orderId: null,
    batchId,
    remark: chance(0.3) ? "月度补货" : "常规补货",
    createdAt: d,
  });
}
