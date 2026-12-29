import { StrategyHome } from "../components/strategy/strategy-home";
import { buildStrategyDemoPreview } from "../lib/strategy/strategy-demo-preview";

export default function StrategyPage() {
  return <StrategyHome demoPreview={buildStrategyDemoPreview()} />;
}
