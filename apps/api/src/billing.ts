import { randomUUID } from "node:crypto";

export const GENERATION_COST_CREDITS = 200;

export interface WalletRecord {
  userId: string;
  availableCredits: number;
  frozenCredits: number;
  totalSpentCredits: number;
  updatedAt: string;
}

export type LedgerType = "grant" | "hold" | "settle" | "refund";

export interface BillingLedgerRecord {
  id: string;
  userId: string;
  jobId?: string;
  type: LedgerType;
  amount: number;
  description: string;
  createdAt: string;
}

export interface BillingStore {
  getWallet(userId: string): Promise<WalletRecord>;
  holdCredits(userId: string, jobId: string, amount: number): Promise<WalletRecord>;
  settleCredits(userId: string, jobId: string): Promise<WalletRecord>;
  refundCredits(userId: string, jobId: string): Promise<WalletRecord>;
  grantCredits(userId: string, amount: number, description?: string): Promise<WalletRecord>;
  getLedger(userId: string): Promise<BillingLedgerRecord[]>;
}

export class InMemoryBillingStore implements BillingStore {
  private wallets = new Map<string, WalletRecord>();
  private holds = new Map<string, { userId: string; jobId: string; amount: number }>();
  private ledgers: BillingLedgerRecord[] = [];
  private initialGrant: number;

  constructor(options?: { initialGrant?: number }) {
    this.initialGrant = options?.initialGrant ?? 1000;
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

    // 检查是否已为该 jobId 冻结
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
}
