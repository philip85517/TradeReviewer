import '../components/strategy-workbench/workbench.css';
import '../components/strategy-workbench/strategy-navigation.css';
import '../components/strategy-workbench/catalog-ui.css';
import { StrategyApp } from '../components/strategy-workbench/strategy-app';
export const metadata = { title: '策略台 · 实验工作台' };
export default function StrategyPage() {
  return <StrategyApp catalogUrl={process.env.TRADEREVIEW_STRATEGY_MOCK_CATALOG_URL} />;
}
