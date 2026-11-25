// Removes every row one business owns, in an order SQLite's foreign keys
// accept. Used by POST /api/business/delete (routes/business.js), which runs
// it inside its own transaction.
//
// Why this is its own file (2026-11-25): the delete route used to list the
// tables by hand, and every table added after it was written (vendors,
// purchases, support tickets, time entries, retainer entries, invoice
// comments, terms templates, suggestions, cloud backup connections, the
// error log) was missing from that list. Any business that had even one row
// in one of them hit "FOREIGN KEY constraint failed" and could not be
// deleted. Two safety nets keep that from happening again: foreign key
// checks are deferred to the end of the transaction, and a final sweep
// deletes from any other table that carries a business_id column.
import { db } from "../db.js";

// Tables the final sweep must never touch: the business row itself is
// deleted by the caller, and users and memberships need extra care there.
const SWEEP_SKIP = new Set(["businesses", "users", "memberships"]);

export function deleteBusinessData(businessId) {
  // Applies to the current transaction only and switches itself off at
  // commit. Rows may then be removed in any order as long as nothing still
  // points at a deleted row when the transaction ends.
  db.pragma("defer_foreign_keys = ON");

  const run = (sql) => db.prepare(sql).run(businessId);

  // Break the invoices <-> recurring_invoices cycle and the quote pointer.
  run("UPDATE invoices SET recurring_invoice_id = NULL WHERE business_id = ?");
  run("UPDATE recurring_invoices SET last_generated_invoice_id = NULL WHERE business_id = ?");
  run("UPDATE quotes SET converted_invoice_id = NULL WHERE business_id = ?");

  // Support chat, error log, suggestions and other small per business tables.
  run("DELETE FROM support_messages WHERE ticket_id IN (SELECT id FROM support_tickets WHERE business_id = ?)");
  run("DELETE FROM support_tickets WHERE business_id = ?");
  run("DELETE FROM error_log WHERE business_id = ?");
  run("DELETE FROM suggestions WHERE business_id = ?");
  run("DELETE FROM cloud_backup_connections WHERE business_id = ?");
  run("DELETE FROM terms_templates WHERE business_id = ?");
  run("DELETE FROM retainer_transactions WHERE business_id = ?");
  run("DELETE FROM time_entries WHERE business_id = ?");

  // Everything hanging off an invoice, quote, credit note or schedule.
  run("DELETE FROM invoice_comments WHERE business_id = ?");
  run("DELETE FROM invoice_edit_history WHERE business_id = ?");
  run("DELETE FROM payments WHERE invoice_id IN (SELECT id FROM invoices WHERE business_id = ?)");
  run("DELETE FROM invoice_line_items WHERE invoice_id IN (SELECT id FROM invoices WHERE business_id = ?)");
  run("DELETE FROM quote_line_items WHERE quote_id IN (SELECT id FROM quotes WHERE business_id = ?)");
  run("DELETE FROM credit_note_line_items WHERE credit_note_id IN (SELECT id FROM credit_notes WHERE business_id = ?)");
  run("DELETE FROM recurring_invoice_line_items WHERE recurring_invoice_id IN (SELECT id FROM recurring_invoices WHERE business_id = ?)");

  run("DELETE FROM quotes WHERE business_id = ?");
  run("DELETE FROM credit_notes WHERE business_id = ?");
  run("DELETE FROM invoices WHERE business_id = ?");
  run("DELETE FROM recurring_invoices WHERE business_id = ?");

  // Purchases point at vendors, so they go first.
  run("DELETE FROM purchases WHERE business_id = ?");
  run("DELETE FROM vendors WHERE business_id = ?");
  run("DELETE FROM stock_adjustments WHERE business_id = ?");
  run("DELETE FROM customers WHERE business_id = ?");
  run("DELETE FROM items WHERE business_id = ?");
  run("DELETE FROM invoice_number_counters WHERE business_id = ?");
  run("DELETE FROM login_events WHERE business_id = ?");

  // Final sweep: any table, present or added in future, that has a
  // business_id column and was not listed above.
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .all()
    .map((row) => row.name);
  for (const table of tables) {
    if (SWEEP_SKIP.has(table)) continue;
    const hasBusinessId = db
      .prepare(`PRAGMA table_info("${table.replace(/"/g, '""')}")`)
      .all()
      .some((col) => col.name === "business_id");
    if (hasBusinessId) {
      run(`DELETE FROM "${table.replace(/"/g, '""')}" WHERE business_id = ?`);
    }
  }
}

// Called for each login that is being removed because it had no other
// business left. Clears the rows that point at that login so deleting the
// user row does not fail.
export function detachUserRows(userId) {
  db.prepare("DELETE FROM password_reset_tokens WHERE user_id = ?").run(userId);
  db.prepare("DELETE FROM login_events WHERE user_id = ?").run(userId);
  db.prepare("DELETE FROM announcement_reads WHERE user_id = ?").run(userId);
  db.prepare("UPDATE suggestions SET user_id = NULL WHERE user_id = ?").run(userId);
  db.prepare("UPDATE invoice_edit_history SET edited_by_user_id = NULL WHERE edited_by_user_id = ?").run(userId);
}
