"use client";

import type { ReactNode } from "react";

import { UnifiedPageHeader } from "../workspace/unified-page-header";
import styles from "./settings-form.module.css";

export type SettingsPageProps = {
  principalSlot?: ReactNode;
  fxSlot?: ReactNode;
  cashSlot?: ReactNode;
  accountMigrationSlot?: ReactNode;
  instrumentCount: number;
  scopeControls?: ReactNode;
  globalTools?: ReactNode;
  scopeTools?: ReactNode;
};

export function SettingsPage({
  principalSlot,
  fxSlot,
  cashSlot,
  accountMigrationSlot,
  instrumentCount,
  scopeControls,
  globalTools,
  scopeTools,
}: SettingsPageProps) {
  return (
    <section className="data-management settings-page unified-data-management" aria-label="设置">
      <UnifiedPageHeader
        layout="room"
        className="data-management-unified-header settings-page-unified-header"
        title="设置"
        description="账户与计价"
        status={<strong>{instrumentCount} 个已导入标的</strong>}
        scopeControls={scopeControls ?? null}
        globalTools={globalTools}
        scopeTools={scopeTools}
      />

      <div className="data-management-content settings-page-content">
        <div className="data-management-grid settings-page-grid">
          <section className="data-management-card" aria-label="本金与参考收益率配置">
            <div className="data-management-card-heading">
              <div>
                <span className={styles.settingsTier}>常用配置</span>
                <h2>本金与参考收益率配置</h2>
              </div>
              <span>用于收益参考，不代表账户净值</span>
            </div>
            {principalSlot ?? <p className="data-management-empty">暂无本金配置。</p>}
          </section>

          <section className="data-management-card" aria-label="汇率">
            <div className="data-management-card-heading">
              <div>
                <span className={styles.settingsTier}>常用配置</span>
                <h2>汇率</h2>
              </div>
              <span>人民币估算使用的最新汇率</span>
            </div>
            {fxSlot ?? <p className="data-management-empty">暂无汇率配置。</p>}
          </section>

          <section className="data-management-card" aria-label="现金基准">
            <div className="data-management-card-heading">
              <div>
                <span className={styles.settingsTier}>常用配置</span>
                <h2>现金基准</h2>
              </div>
              <span>余额按账户、原币和截至时间记录</span>
            </div>
            {cashSlot ?? <p className="data-management-empty">暂无现金基准配置。</p>}
          </section>

          {accountMigrationSlot && (
            <section
              className={`data-management-card data-management-account-migration ${styles.maintenanceCard}`}
              aria-label="TradingView 账户迁移预览"
              style={{ gridColumn: "1 / -1" }}
            >
              <div className="data-management-card-heading">
                <div>
                  <span className={styles.settingsTier}>低频维护</span>
                  <h2>TradingView 账户迁移预览</h2>
                </div>
                <span>预览和回退预检只读；确认提交才写入归并记录</span>
              </div>
              {accountMigrationSlot}
            </section>
          )}
        </div>
      </div>
    </section>
  );
}
