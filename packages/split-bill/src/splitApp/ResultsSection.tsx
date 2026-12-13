import type { CurrencyLedger } from "./split.types.ts";
import {
  calculatedLedgers,
  findSettledMark,
  hasMultipleCurrencies,
  isTransferSettled,
  setTransferSettled,
  settledTransfers,
  useExchangeRates,
} from "../state/billState";
import { getCurrencySymbol } from "../utils/currency.utils.ts";
import ExchangeRates from "./ExchangeRates.tsx";
import { ReportExport } from "./ReportExport.tsx";
import SettlementSettings from "./SettlementSettings.tsx";
import styles from "./ResultsSection.module.css";

function LedgerView({
  ledger,
  showCurrencyHeading,
}: {
  ledger: CurrencyLedger;
  showCurrencyHeading: boolean;
}) {
  const { currency, settlement } = ledger;
  const marks = settledTransfers.value;
  const settledCount = settlement.transfers.filter((t) =>
    isTransferSettled(t, marks),
  ).length;

  return (
    <div class={styles.ledger}>
      {showCurrencyHeading && <h3 class={styles.ledgerHeading}>{currency}</h3>}

      <div class={styles.settlementSection}>
        <div class={styles.settlementHeader}>
          <h4>Payment Settlement</h4>
          {!showCurrencyHeading && <SettlementSettings />}
        </div>

        {settlement.transfers.length > 0 ? (
          <div class={styles.transfers}>
            <p class={styles.transferCount}>
              {settlement.totalTransactions} transaction
              {settlement.totalTransactions !== 1 ? "s" : ""} needed
              {settledCount > 0 && ` · ${settledCount} settled`}
            </p>
            {settlement.transfers.map((transfer) => {
              const settled = isTransferSettled(transfer, marks);
              const staleMark = settled
                ? undefined
                : findSettledMark(transfer, marks);
              const symbol = getCurrencySymbol(transfer.currency);
              return (
                <label
                  key={`${transfer.fromPersonId}->${transfer.toPersonId}`}
                  class={`${styles.transferItem} ${settled ? styles.transferSettled : ""}`}
                >
                  <input
                    type="checkbox"
                    class={styles.settledCheckbox}
                    checked={settled}
                    onChange={(e) =>
                      setTransferSettled(transfer, e.currentTarget.checked)
                    }
                    aria-label={`${transfer.fromPersonName} paid ${transfer.toPersonName}`}
                  />
                  <span class={styles.from}>{transfer.fromPersonName}</span>
                  <span class={styles.arrow}>→</span>
                  <span class={styles.to}>{transfer.toPersonName}</span>
                  <span class={styles.amount}>
                    {symbol}
                    {transfer.amount.toFixed(2)}
                  </span>
                  {staleMark && (
                    <span class={styles.staleNote}>
                      Marked paid at {symbol}
                      {staleMark.amount.toFixed(2)} — amount changed since
                    </span>
                  )}
                </label>
              );
            })}
            {settledCount === settlement.transfers.length && (
              <p class={styles.settledMessage}>All payments settled!</p>
            )}
          </div>
        ) : settlement.isBalanced ? (
          <p class={styles.settledMessage}>
            All balanced! No transfers needed.
          </p>
        ) : null}

        {!settlement.isBalanced && (
          <div class={styles.warning}>
            Settlement isn't balanced — the recorded payments don't add up to
            the total owed. Check that every item has a payer and that the
            amounts paid match the item prices.
          </div>
        )}
      </div>
    </div>
  );
}

export default function ResultsSection() {
  const ledgers = calculatedLedgers.value;
  const hasPeople = ledgers.some((l) => l.totals.length > 0);

  if (!hasPeople) {
    return (
      <p class={styles.emptyMessage}>Add people and items to see results</p>
    );
  }

  const multipleLedgers = ledgers.length > 1;
  const showRateEditor = hasMultipleCurrencies.value && useExchangeRates.value;

  return (
    <div class={styles.resultsSection}>
      {showRateEditor && <ExchangeRates />}

      {/* With multiple per-currency ledgers the settlement method applies to
          all of them, so surface the method picker once at the top. */}
      {multipleLedgers && (
        <div class={styles.globalSettlementHeader}>
          <span class={styles.multiCurrencyNote}>
            Currencies are settled separately
          </span>
          <SettlementSettings />
        </div>
      )}

      {ledgers.map((ledger) => (
        <LedgerView
          key={ledger.currency}
          ledger={ledger}
          showCurrencyHeading={multipleLedgers}
        />
      ))}

      <ReportExport />
    </div>
  );
}
