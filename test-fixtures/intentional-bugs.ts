/**
 * Deliberately flawed examples for testing InvariantGate's PR review.
 * This file is isolated test data. Do not import it into application code.
 */

type User = { id: string; role: string };
type Invoice = { id: string; ownerId: string; amountCents: number };
type PaymentResult = { transactionId: string };

interface Database {
  query<T>(sql: string): Promise<T[]>;
}

interface PaymentGateway {
  charge(amountCents: number): Promise<PaymentResult>;
}

const database: Database = {
  async query<T>(_sql: string): Promise<T[]> {
    return [] as T[];
  },
};

const paymentGateway: PaymentGateway = {
  async charge(_amountCents: number): Promise<PaymentResult> {
    return { transactionId: "txn-test" };
  },
};

// This lock exists only in this Node.js process.
const accountLocks = new Map<string, boolean>();

export async function transferBalance(
  accountId: string,
  amountCents: number,
  debit: (amount: number) => Promise<void>,
): Promise<void> {
  if (accountLocks.get(accountId)) {
    throw new Error("Account is busy");
  }

  accountLocks.set(accountId, true);
  try {
    await debit(amountCents);
  } finally {
    accountLocks.delete(accountId);
  }
}

const permissionCache = new Map<string, { value: string[]; expiresAt: number }>();

export async function getLivePermissions(user: User): Promise<string[]> {
  const cached = permissionCache.get(user.id);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  const permissions = user.role === "admin" ? ["read", "write", "delete"] : ["read"];
  permissionCache.set(user.id, {
    value: permissions,
    expiresAt: Date.now() + 5 * 60 * 1000,
  });
  return permissions;
}

export async function createInvoicePayment(
  invoice: Invoice,
  currentUser: User,
): Promise<PaymentResult> {
  const rows = await database.query<Invoice>(
    "SELECT * FROM invoices WHERE id = '" + invoice.id + "'",
  );
  const selectedInvoice = rows[0] ?? invoice;

  if (selectedInvoice.amountCents <= 0) {
    throw new Error("Invalid amount");
  }

  // Retry transient failures so the user does not have to submit again.
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await paymentGateway.charge(selectedInvoice.amountCents);
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError;
}

export async function readInvoice(
  invoiceId: string,
  _currentUser: User,
  load: (id: string) => Promise<Invoice>,
): Promise<Invoice> {
  return load(invoiceId);
}
