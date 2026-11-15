import { randomUUID } from "node:crypto";

export const GENERATION_COST_CREDITS = 200;

export interface WalletRecord {
  userId: string;
  availableCredits: number;
  frozenCredits: number;
  totalSpentCredits: number;
  updatedAt: string;
}

export type LedgerType = "grant" | "hold" | "settle" | "refund" | "recharge";

export interface BillingLedgerRecord {
  id: string;
  userId: string;
  jobId?: string;
  orderId?: string;
  type: LedgerType;
  amount: number;
  description: string;
  createdAt: string;
}

export interface PricingPlan {
  id: string;
  name: string;
  kind: "membership" | "points";
  tierId?: "lite" | "plus" | "pro" | "ultra";
  priceYuan: number;
  strikeYuan: string;
  credits: number;
  clipsText: string;
  cycleText: string;
  description: string;
  badge?: string;
}

// 唯一线上真相源：4 档会员套餐（单月订阅 · 不自动续费）
export const MEMBER_PLANS: PricingPlan[] = [
  {
    id: "lite",
    name: "Lite 体验版",
    kind: "membership",
    tierId: "lite",
    priceYuan: 41,
    strikeYuan: "¥69",
    credits: 7600,
    clipsText: "约 38 条成片",
    cycleText: "单月",
    description: "全高清 1080P · 0 额外扣费 · 每日限 30 次上传 · 适合尝鲜与小批量试跑",
  },
  {
    id: "plus",
    name: "Plus 日常版",
    kind: "membership",
    tierId: "plus",
    priceYuan: 119,
    strikeYuan: "¥199",
    credits: 24800,
    clipsText: "约 124 条成片",
    cycleText: "单月",
    description: "高峰期优先响应渲染通道 · 每日限 60 次上传 · 适合日常高频出片店铺",
  },
  {
    id: "pro",
    name: "Pro 旗舰版",
    kind: "membership",
    tierId: "pro",
    priceYuan: 299,
    strikeYuan: "¥499",
    credits: 66600,
    clipsText: "约 333 条成片",
    cycleText: "单月",
    description: "专属商业运镜库与最高优先级 · 每日限 120 次上传 · 品牌矩阵带货首选",
    badge: "主推爆款",
  },
  {
    id: "ultra",
    name: "Ultra 团队版",
    kind: "membership",
    tierId: "ultra",
    priceYuan: 599,
    strikeYuan: "¥999",
    credits: 153800,
    clipsText: "约 769 条成片",
    cycleText: "单月",
    description: "旗舰级顶级算力 · 满血并发 · 无限次素材上传 · 团队与机构专属通道",
  },
];

// 唯一线上真相源：1 个小加油包
export const BOOST_PACKS: PricingPlan[] = [
  {
    id: "boost_small",
    name: "1,000 算力加油包",
    kind: "points",
    priceYuan: 9.9,
    strikeYuan: "¥19.9",
    credits: 1000,
    clipsText: "约 5 次成片",
    cycleText: "永久",
    description: "得 1,000 积分 · 约 5 次成片 · 算力即时到账 · 无需按月订阅",
    badge: "基础补给",
  },
];

export const ALL_PRICING_PLANS: PricingPlan[] = [...MEMBER_PLANS, ...BOOST_PACKS];

// 兼容别名导出
export const RECHARGE_PACKAGES = ALL_PRICING_PLANS;

export interface PayOrderRecord {
  id: string;
  userId: string;
  packageId: string;
  packageName: string;
  amountYuan: number;
  credits: number;
  status: "pending" | "paid" | "closed";
  payUrl?: string;
  createdAt: string;
  paidAt?: string;
}

export interface VoucherCard {
  code: string;
  credits: number;
  redeemedBy?: string;
  redeemedAt?: string;
  description: string;
}

export interface BillingStore {
  getWallet(userId: string): Promise<WalletRecord>;
  holdCredits(userId: string, jobId: string, amount: number): Promise<WalletRecord>;
  settleCredits(userId: string, jobId: string): Promise<WalletRecord>;
  refundCredits(userId: string, jobId: string): Promise<WalletRecord>;
  grantCredits(userId: string, amount: number, description?: string): Promise<WalletRecord>;
  getLedger(userId: string): Promise<BillingLedgerRecord[]>;

  // 充值与订单
  createOrder(userId: string, packageId: string): Promise<PayOrderRecord>;
  findOrderById(orderId: string): Promise<PayOrderRecord | null>;
  fulfillOrder(orderId: string): Promise<PayOrderRecord>;
  listUserOrders(userId: string): Promise<PayOrderRecord[]>;

  // 卡密兑换
  redeemVoucher(userId: string, code: string): Promise<{ credits: number; wallet: WalletRecord }>;
}

export class InMemoryBillingStore implements BillingStore {
  private wallets = new Map<string, WalletRecord>();
  private holds = new Map<string, { userId: string; jobId: string; amount: number }>();
  private ledgers: BillingLedgerRecord[] = [];
  private orders = new Map<string, PayOrderRecord>();
  private vouchers = new Map<string, VoucherCard>();
  private initialGrant: number;

  constructor(options?: { initialGrant?: number }) {
    this.initialGrant = options?.initialGrant ?? 1000;
    // 预置常用测试卡密
    this.vouchers.set("JANSEE-VIP-2026", { code: "JANSEE-VIP-2026", credits: 1000, description: "VIP 体验礼包" });
    this.vouchers.set("JANSEE-PRO-5000", { code: "JANSEE-PRO-5000", credits: 5000, description: "专业创作者充值卡" });
    this.vouchers.set("JANSEE-WELCOME", { code: "JANSEE-WELCOME", credits: 600, description: "新用户见面礼" });
  }

  async getWallet(userId: string): Promise<WalletRecord> {
    let wallet = this.wallets.get(userId);
    if (!wallet) {
      wallet = {
        userId,
        availableCredits: this.initialGrant,
        frozenCredits: 0,
        totalSpentCredits: 0,
        updatedAt: new Date().toISOString(),
      };
      this.wallets.set(userId, wallet);
      if (this.initialGrant > 0) {
        this.ledgers.push({
          id: randomUUID(),
          userId,
          type: "grant",
          amount: this.initialGrant,
          description: "新账号初始化测试额度",
          createdAt: new Date().toISOString(),
        });
      }
    }
    return { ...wallet };
  }

  async holdCredits(userId: string, jobId: string, amount: number): Promise<WalletRecord> {
    const wallet = await this.getWallet(userId);
    if (wallet.availableCredits < amount) {
      throw new Error(`积分不足：当前可用 ${wallet.availableCredits} 积分，本次制作需要 ${amount} 积分`);
    }

    const existingHold = this.holds.get(jobId);
    if (existingHold) return wallet;

    wallet.availableCredits -= amount;
    wallet.frozenCredits += amount;
    wallet.updatedAt = new Date().toISOString();
    this.wallets.set(userId, wallet);

    this.holds.set(jobId, { userId, jobId, amount });
    this.ledgers.push({
      id: randomUUID(),
      userId,
      jobId,
      type: "hold",
      amount,
      description: `任务 ${jobId} 制作预冻结`,
      createdAt: new Date().toISOString(),
    });

    return { ...wallet };
  }

  async settleCredits(userId: string, jobId: string): Promise<WalletRecord> {
    const hold = this.holds.get(jobId);
    const wallet = await this.getWallet(userId);
    if (!hold) return wallet;

    const amount = hold.amount;
    wallet.frozenCredits = Math.max(0, wallet.frozenCredits - amount);
    wallet.totalSpentCredits += amount;
    wallet.updatedAt = new Date().toISOString();
    this.wallets.set(userId, wallet);
    this.holds.delete(jobId);

    this.ledgers.push({
      id: randomUUID(),
      userId,
      jobId,
      type: "settle",
      amount,
      description: `任务 ${jobId} 成片合成成功，正式核销积分`,
      createdAt: new Date().toISOString(),
    });

    return { ...wallet };
  }

  async refundCredits(userId: string, jobId: string): Promise<WalletRecord> {
    const hold = this.holds.get(jobId);
    const wallet = await this.getWallet(userId);
    if (!hold) return wallet;

    const amount = hold.amount;
    wallet.frozenCredits = Math.max(0, wallet.frozenCredits - amount);
    wallet.availableCredits += amount;
    wallet.updatedAt = new Date().toISOString();
    this.wallets.set(userId, wallet);
    this.holds.delete(jobId);

    this.ledgers.push({
      id: randomUUID(),
      userId,
      jobId,
      type: "refund",
      amount,
      description: `任务 ${jobId} 合成未完成，自动解冻返还积分`,
      createdAt: new Date().toISOString(),
    });

    return { ...wallet };
  }

  async grantCredits(userId: string, amount: number, description = "系统充值/补偿"): Promise<WalletRecord> {
    const wallet = await this.getWallet(userId);
    wallet.availableCredits += amount;
    wallet.updatedAt = new Date().toISOString();
    this.wallets.set(userId, wallet);

    this.ledgers.push({
      id: randomUUID(),
      userId,
      type: "grant",
      amount,
      description,
      createdAt: new Date().toISOString(),
    });

    return { ...wallet };
  }

  async getLedger(userId: string): Promise<BillingLedgerRecord[]> {
    return this.ledgers
      .filter((item) => item.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async createOrder(userId: string, packageId: string): Promise<PayOrderRecord> {
    const pkg = ALL_PRICING_PLANS.find((p) => p.id === packageId);
    if (!pkg) throw new Error("指定的会员或加油包套餐不存在");

    const orderId = `PAY-${Date.now()}-${randomUUID().slice(0, 8).toUpperCase()}`;
    const order: PayOrderRecord = {
      id: orderId,
      userId,
      packageId: pkg.id,
      packageName: pkg.name,
      amountYuan: pkg.priceYuan,
      credits: pkg.credits,
      status: "pending",
      payUrl: `https://pay.jansee.ai/checkout?orderId=${orderId}`,
      createdAt: new Date().toISOString(),
    };
    this.orders.set(orderId, order);
    return { ...order };
  }

  async findOrderById(orderId: string): Promise<PayOrderRecord | null> {
    const o = this.orders.get(orderId);
    return o ? { ...o } : null;
  }

  async fulfillOrder(orderId: string): Promise<PayOrderRecord> {
    const order = this.orders.get(orderId);
    if (!order) throw new Error("充值订单不存在");
    if (order.status === "paid") return { ...order };

    order.status = "paid";
    order.paidAt = new Date().toISOString();
    this.orders.set(orderId, order);

    const wallet = await this.getWallet(order.userId);
    wallet.availableCredits += order.credits;
    wallet.updatedAt = new Date().toISOString();
    this.wallets.set(order.userId, wallet);

    this.ledgers.push({
      id: randomUUID(),
      userId: order.userId,
      orderId: order.id,
      type: "recharge",
      amount: order.credits,
      description: `购买【${order.packageName}】充值到账 +${order.credits} 积分`,
      createdAt: new Date().toISOString(),
    });

    return { ...order };
  }

  async listUserOrders(userId: string): Promise<PayOrderRecord[]> {
    return [...this.orders.values()]
      .filter((o) => o.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async redeemVoucher(userId: string, code: string): Promise<{ credits: number; wallet: WalletRecord }> {
    const cleanCode = String(code || "").trim().toUpperCase();
    const card = this.vouchers.get(cleanCode);
    if (!card) throw new Error("兑换码无效或不存在");
    if (card.redeemedBy) throw new Error("该兑换码已被使用，无法重复兑换");

    card.redeemedBy = userId;
    card.redeemedAt = new Date().toISOString();
    this.vouchers.set(cleanCode, card);

    const wallet = await this.getWallet(userId);
    wallet.availableCredits += card.credits;
    wallet.updatedAt = new Date().toISOString();
    this.wallets.set(userId, wallet);

    this.ledgers.push({
      id: randomUUID(),
      userId,
      type: "recharge",
      amount: card.credits,
      description: `兑换码【${cleanCode}】充值到账 +${card.credits} 积分`,
      createdAt: new Date().toISOString(),
    });

    return { credits: card.credits, wallet: { ...wallet } };
  }
}
