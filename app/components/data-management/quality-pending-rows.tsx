import styles from "./quality-details.module.css";

const pendingLabels = ["交易盈亏可信度", "持仓估值行情", "历史复盘 K 线", "人民币估算汇率"] as const;

export function QualityPendingRows({ includeDetails }: { includeDetails: boolean }) {
  return (
    <>
      <div className={styles.pendingRows} aria-hidden="true">
        {pendingLabels.map(label => <span key={label}>{label}</span>)}
      </div>
      {includeDetails && <div className={styles.pendingDetails} aria-hidden="true">
        {["transaction", "holdings", "historical", "fx"].map(id => <div className={styles.pendingDetail} key={id} />)}
      </div>}
    </>
  );
}
