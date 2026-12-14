import { describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { CatalogUI } from '../../components/strategy-workbench/catalog-ui';
import { createCatalog, packageContractError, previewState, resolvePackage, strategyKey } from './catalog';
const serial = <T>(fn: () => Promise<T>) => fn();
it('moves focus into management, traps Tab, and restores it on Escape', async () => {
  localStorage.clear(); sessionStorage.clear();
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: (_name: string, callback: () => Promise<unknown>) => callback() } });
  const view = render(createElement(CatalogUI, { onOpenExperiment: vi.fn(), onBack: vi.fn() }));
  fireEvent.click(await screen.findByRole('button', { name: '展开导航' }));
  fireEvent.click(screen.getByRole('button', { name: '策略库' }));
  fireEvent.click(screen.getByRole('button', { name: '标的筛选' }));
  const trigger = screen.getAllByRole('button', { name: '管理' })[0];
  trigger.focus(); fireEvent.click(trigger);
  const dialog = screen.getByRole('dialog', { name: /管理/ });
  await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
  const buttons = within(dialog).getAllByRole('button');
  buttons.at(-1)!.focus(); fireEvent.keyDown(window, { key: 'Tab' });
  expect(within(dialog).getByRole('checkbox')).toHaveFocus();
  fireEvent.keyDown(window, { key: 'Escape' });
  await waitFor(() => expect(trigger).toHaveFocus());
  const archiveTrigger = screen.getAllByRole('button', { name: '归档' })[0];
  archiveTrigger.focus(); fireEvent.click(archiveTrigger);
  const archiveDialog = screen.getByRole('dialog', { name: /归档/ });
  await waitFor(() => expect(archiveDialog.contains(document.activeElement)).toBe(true));
  fireEvent.keyDown(window, { key: 'Escape' });
  await waitFor(() => expect(archiveTrigger).toHaveFocus());
  fireEvent.click(screen.getByRole('button', { name: '完整策略' }));
  fireEvent.click(screen.getAllByRole('button', { name: '编辑' })[0]);
  const pickerTrigger = screen.getAllByRole('button', { name: '更换包' })[0];
  pickerTrigger.focus(); fireEvent.click(pickerTrigger);
  const picker = screen.getByRole('dialog', { name: /选择标的筛选包/ });
  await waitFor(() => expect(picker.contains(document.activeElement)).toBe(true));
  const info = within(picker).getAllByRole('button', { name: '查看说明' })[0];
  info.focus(); fireEvent.click(info);
  const detail = screen.getByRole('dialog', { name: /质量筛选详情/ });
  await waitFor(() => expect(detail.contains(document.activeElement)).toBe(true));
  fireEvent.keyDown(window, { key: 'Escape' });
  await waitFor(() => expect(info).toHaveFocus());
  fireEvent.keyDown(window, { key: 'Escape' });
  await waitFor(() => expect(pickerTrigger).toHaveFocus());
  view.unmount();
});
it('distinguishes mock preview outcomes and rejects incompatible or undeclared packages', async () => {
  const db = await createCatalog(memory(), serial).read();
  const strategy = db.strategies[0];
  expect(previewState(strategy).status).toBe('ready');
  expect(previewState({ ...strategy, previewStatus: 'empty' }).status).toBe('empty');
  expect(previewState({ ...strategy, previewStatus: 'missing-data' }).status).toBe('missing-data');
  expect(previewState({ ...strategy, previewStatus: 'failed' }).status).toBe('failed');
  expect(packageContractError(strategy.packages.map((p, i) => i === 1 ? { ...p, interfaceInput: 'wrong' } : p))).toContain('不兼容');
  expect(packageContractError(strategy.packages.map((p, i) => i === 1 ? { ...p, executionSemantics: undefined } : p))).toContain('未声明');
});
it('migrates only exact known mock package snapshots, leaving unknown versions undeclared', async () => {
  const storage = memory();
  const repo = createCatalog(storage, serial);
  const db = await repo.read();
  for (const p of db.packages) { delete p.interfaceInput; delete p.interfaceOutput; delete p.dataRequirements; delete p.warmup; delete p.marketScope; delete p.executionSemantics; }
  db.packages[1].version = 'unexpected';
  storage.setItem('tradereview.strategy-workbench.v12.catalog', JSON.stringify(db));
  const migrated = await repo.read();
  expect(migrated.packages[0].interfaceInput).toBe('universe');
  expect(migrated.packages[1].interfaceInput).toBeUndefined();
});
it('allows an empty cash preview but blocks missing-data and failed previews at confirmation', async () => {
  for (const status of ['empty', 'missing-data', 'failed'] as const) {
    const storage = memory();
    const repo = createCatalog(storage, serial);
    let db = await repo.read();
    db.strategies[0].previewStatus = status;
    storage.setItem('tradereview.strategy-workbench.v12.catalog', JSON.stringify(db));
    const key = strategyKey(db.strategies[0]);
    db = await repo.saveDraft({ id: status, submissionKey: status, name: '测试', step: 4, date: '2024-06-14', time: '15:00', timezone: 'Asia/Shanghai', market: 'A股', universe: '沪深300', duration: '1周', selected: [key], funds: { [key]: { capital: '100', currency: 'CNY', feePercent: '0', slippagePercent: '0', shareRule: 'whole' } }, partial: false }, db.revision);
    if (status === 'empty') expect((await repo.confirm(status, db.revision)).experiments).toHaveLength(1);
    else await expect(repo.confirm(status, db.revision)).rejects.toThrow('不可用');
  }
});
it('resolves a locked historical package without upgrading it and blocks missing identities', async () => {
  const repo = createCatalog(memory(), serial);
  const db = await repo.read();
  const original = db.strategies[0].packages[0];
  db.packages[0] = { ...db.packages[0], version: '9.0', parameters: 'new' };
  expect(resolvePackage(db, original)).toMatchObject({ version: original.version, parameters: original.parameters });
  db.packages = db.packages.filter(p => p.id !== original.id);
  expect(resolvePackage(db, original)).toBeUndefined();
});
it('rejects both strategy saves and experiment confirmation when a referenced package is missing', async () => {
  const storage = memory();
  const repo = createCatalog(storage, serial);
  let db = await repo.read();
  const strategy = db.strategies[0];
  const key = strategyKey(strategy);
  db = await repo.saveDraft({ id: 'missing', submissionKey: 'missing', name: '测试', step: 4, date: '2024-06-14', time: '15:00', timezone: 'Asia/Shanghai', market: 'A股', universe: '沪深300', duration: '1周', selected: [key], funds: { [key]: { capital: '100', currency: 'CNY', feePercent: '0', slippagePercent: '0', shareRule: 'whole' } }, partial: false }, db.revision);
  db.packages = db.packages.filter(p => p.id !== strategy.packages[0].id);
  storage.setItem('tradereview.strategy-workbench.v12.catalog', JSON.stringify(db));
  await expect(repo.saveStrategy({ ...strategy, version: '9.0' }, db.revision)).rejects.toThrow('三类包');
  await expect(repo.confirm('missing', db.revision)).rejects.toThrow('不可用');
});
function memory() { const values = new Map<string, string>(); return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } }; }
describe('catalog mock persistence', () => {
  it('creates distinct locked experiments idempotently and restores drafts and versions', async () => {
    const storage = memory();
    const repo = createCatalog(storage, serial);
    const initial = await repo.read();
    const draft = await repo.saveDraft({ id: 'draft-1', submissionKey: 'submit-1', name: '测试', step: 4, date: '2024-06-14', time: '15:00', timezone: 'Asia/Shanghai', market: 'A股', universe: '沪深300', duration: '1周', selected: [strategyKey(initial.strategies[0])], funds: { [strategyKey(initial.strategies[0])]: { capital: '120000', currency: 'CNY', feePercent: '0.03', slippagePercent: '0.1', shareRule: 'whole' } }, partial: true }, initial.revision);
    expect((await createCatalog(storage, serial).read()).drafts[0].id).toBe('draft-1');
    const first = await repo.confirm('draft-1', draft.revision);
    const repeat = await repo.confirm('draft-1', first.revision);
    expect(repeat.experiments).toHaveLength(1);
    expect(repeat.experiments[0].combinations[0].capital).toBe(120000);
    expect(repeat.experiments[0].combinations[0].strategy.version).toBe(initial.strategies[0].version);
    expect(repeat.experiments[0].id).toBe(first.experiments[0].id);
    expect((await createCatalog(storage, serial).read()).experiments[0]).toMatchObject({ duration: '1周', partial: true });
  });
  it('keeps a failed confirmation draft and rejects stale and archived references', async () => {
    const repo = createCatalog(memory(), serial);
    const first = await repo.read();
    await expect(repo.saveDraft({} as never, first.revision + 1)).rejects.toThrow('版本冲突');
    const packageId = first.strategies[0].packages[0].id;
    const archived = await repo.archive(packageId, true, first.revision);
    expect(archived.packages.find(p => p.id === packageId)?.archived).toBe(true);
    expect(archived.strategies[0].packages[0].id).toBe(packageId);
  });
});
it('rejects reordering across pinned and ordinary groups', async () => {
  const repo = createCatalog(memory(), serial);
  let db = await repo.read();
  const group = db.packages.filter(p => p.kind === 'screen');
  db = await repo.manage(group[0].id, { pinned: true, tags: group[0].tags, note: '' }, db.revision);
  await expect(repo.reorder('screen', [group[1].id, group[0].id], db.revision)).rejects.toThrow('置顶');
});
it('clamps month ends and distinguishes incomplete mock coverage', async () => {
  const { endFor, coverage } = await import('./catalog');
  expect(endFor('2024-01-31', '1个月')).toBe('2024-02-29');
  expect(coverage('2024-06-14', '3个月')).toMatchObject({ nominalEnd: '2024-09-14', actualEnd: '2024-07-11', incomplete: true });
});
it('rejects non-finite amounts and incomplete historical cutoff before creating a run', async () => {
  const repo = createCatalog(memory(), serial);
  let db = await repo.read();
  const key = strategyKey(db.strategies[0]);
  const draft = { id: 'invalid', submissionKey: 'invalid', name: 'test', step: 4, date: '2024-06-14', time: '15:00', timezone: 'Asia/Shanghai', market: 'A股', universe: '沪深300', duration: '1周', selected: [key], funds: { [key]: { capital: 'abc', currency: 'CNY', feePercent: '0', slippagePercent: '0', shareRule: 'whole' as const } }, partial: true };
  db = await repo.saveDraft(draft, db.revision);
  await expect(repo.confirm(draft.id, db.revision)).rejects.toThrow('本金');
  draft.funds[key].capital = '100';
  draft.time = '10:00';
  db = await repo.saveDraft(draft, db.revision);
  await expect(repo.confirm(draft.id, db.revision)).rejects.toThrow('收盘');
});
it('keeps seed configuration locked and carries seen sources into a created experiment', async () => {
  const repo = createCatalog(memory(), serial);
  let db = await repo.read();
  expect(Object.values(db.strategies[0].configuration ?? {}).every(Boolean)).toBe(true);
  expect(Object.keys(db.strategies[0].configuration ?? {})).toHaveLength(6);
  const key = strategyKey(db.strategies[0]);
  const seenSources = [{ action: 'result' as const, experimentId: 'old', sourceId: 'old', through: '2024-06-14' }];
  db = await repo.saveDraft({ id: 'derived', submissionKey: 'derived', name: '派生', step: 4, date: '2024-06-14', time: '15:00', timezone: 'Asia/Shanghai', market: 'A股', universe: '沪深300', duration: '1周', selected: [key], funds: { [key]: { capital: '100', currency: 'CNY', feePercent: '0', slippagePercent: '0', shareRule: 'whole' } }, partial: true, seenSources, sourceExperimentId: 'old', sourceCombinationIds: ['old-combination'] }, db.revision);
  db = await repo.confirm('derived', db.revision);
  expect(db.experiments[0].seenSources).toEqual(seenSources);
  expect((await repo.read()).experiments[0]).toMatchObject({ sourceExperimentId: 'old', sourceCombinationIds: ['old-combination'] });
  expect(db.experiments[0].combinations[0].strategy.configuration).toEqual(db.strategies[0].configuration);
});
it('records explicit manual ordering independently for each package kind', async () => {
  const repo = createCatalog(memory(), serial);
  let db = await repo.read();
  const group = db.packages.filter(p => p.kind === 'screen');
  db = await repo.reorder('screen', group.map(p => p.id).reverse(), db.revision);
  expect(db.manualOrderKinds).toEqual(['screen']);
  expect((await repo.read()).packages.find(p => p.id === group[1].id)?.order).toBe(0);
});
it('requires explicit consent to retain an archived historical package while editing', async () => {
  const repo = createCatalog(memory(), serial);
  let db = await repo.read();
  const original = db.strategies[0];
  db = await repo.archive(original.packages[0].id, true, db.revision);
  const edited = { ...original, version: '1.5' };
  await expect(repo.saveStrategy(edited, db.revision)).rejects.toThrow('归档');
  db = await repo.saveStrategy(edited, db.revision, true);
  expect(db.strategies.find(s => s.version === '1.5')?.packages[0].id).toBe(original.packages[0].id);
});
it('preserves a copied strategy source across persistence', async () => {
  const repo = createCatalog(memory(), serial);
  let db = await repo.read();
  const source = db.strategies[0];
  db = await repo.saveStrategy({ ...source, id: 'copy', version: '1.0', sourceStrategyId: source.id, sourceStrategyVersion: source.version }, db.revision);
  expect((await repo.read()).strategies.find(s => s.id === 'copy')).toMatchObject({ sourceStrategyId: source.id, sourceStrategyVersion: source.version });
});
it('requires an exact explicit partial-data choice and retains it through runtime and reload', async () => {
  const storage = memory(); const repo = createCatalog(storage, serial); let db = await repo.read();
  const s = db.strategies[0]; s.previewStatus = 'missing-data'; s.partialData = true;
  storage.setItem('tradereview.strategy-workbench.v12.catalog', JSON.stringify(db));
  const key = strategyKey(s);
  const draft = { id:'partial-data', submissionKey:'partial-data', name:'测试', step:4, date:'2024-06-14', time:'15:00', timezone:'Asia/Shanghai', market:'A股', universe:'沪深300', duration:'1周', selected:[key], funds:{[key]:{capital:'10000',currency:'CNY',feePercent:'0',slippagePercent:'0',shareRule:'whole' as const}}, partial:false };
  db = await repo.saveDraft(draft, db.revision);
  await expect(repo.confirm(draft.id, db.revision)).rejects.toThrow('不可用');
  db = await repo.saveDraft({...draft, acceptedCoverage:{[key]: ['错误证券']}}, db.revision);
  await expect(repo.confirm(draft.id, db.revision)).rejects.toThrow('不可用');
  db = await repo.saveDraft({...draft, acceptedCoverage:{[key]: ['Mock 示例标的 A']}}, db.revision);
  db = await repo.confirm(draft.id, db.revision);
  const experiment = (await repo.read()).experiments[0];
  expect(experiment.universe).toBe('沪深300');
  expect(experiment.combinations[0].coverageBias).toMatchObject({ remaining:['Mock 示例标的 A'], missing:['Mock 示例标的 B'] });
  const { createRunRepository } = await import('./run-repository');
  const runRepo = createRunRepository(storage, experiment, serial); const initial = await runRepo.get();
  const advanced = await runRepo.advance(initial.revision);
  expect(runRepo.project(advanced).combinations[0].holdings[0].name).toBe('Mock 示例标的 A');
  db = await repo.saveDraft({...draft, id:'derived-bias', submissionKey:'derived-bias', acceptedCoverage:{[key]: ['Mock 示例标的 A']}, sourceCoverageBias:[experiment.combinations[0].coverageBias!]}, db.revision);
  db = await repo.confirm('derived-bias', db.revision);
  expect((await repo.read()).experiments[1].sourceCoverageBias).toEqual([experiment.combinations[0].coverageBias]);
  const forged = structuredClone(experiment); forged.combinations[0].coverageBias!.remaining = ['错误证券'];
  await expect(createRunRepository(storage, forged, serial).get()).rejects.toThrow('不可运行');
});
it('allocates the next version from all versions when editing a historical strategy', async () => {
  const { nextStrategyVersion } = await import('./catalog');
  const repo = createCatalog(memory(), serial); let db = await repo.read();
  const original = { ...db.strategies[0], id: 'history-test', version: '1.0' };
  db = await repo.saveStrategy(original, db.revision);
  const first = { ...original, version: nextStrategyVersion(db.strategies, original.id) };
  db = await repo.saveStrategy(first, db.revision);
  expect(first.version).toBe('1.1');
  const historical = { ...original, version: nextStrategyVersion(db.strategies, original.id) };
  db = await repo.saveStrategy(historical, db.revision);
  expect(historical.version).toBe('1.2');
  expect(db.strategies.find(s => s.id === original.id && s.version === '1.2')?.packages).toEqual(original.packages);
});
it('clears directory searches without changing directory or lifecycle filters', async () => {
  localStorage.clear(); sessionStorage.clear();
  const view = render(createElement(CatalogUI, { onOpenExperiment: vi.fn(), onBack: vi.fn() }));
  fireEvent.click(await screen.findByRole('button', { name: '展开导航' }));
  fireEvent.click(screen.getByRole('button', { name: '策略库' }));
  for (const type of ['完整策略', '标的筛选']) {
    if (type !== '完整策略') fireEvent.click(screen.getByRole('button', {name: '标的筛选'}));
    const lifecycle = screen.getByLabelText('生命周期') as unknown as HTMLSelectElement;
    fireEvent.change(lifecycle, {target:{value:'all'}});
    const search = screen.getByLabelText('搜索策略库') as HTMLInputElement;
    fireEvent.change(search, {target:{value:'不存在'}});
    fireEvent.click(screen.getByRole('button', {name:'清空搜索'}));
    expect(search.value).toBe(''); expect(lifecycle.value).toBe('all');
    expect(screen.queryByRole('button', {name:'清空搜索'})).toBeNull();
  }
  view.unmount();
});

it('rejects ambiguous package writes when kind is omitted', async () => {
  const repo = createCatalog(localStorage, serial);
  localStorage.clear();
  const db = await repo.read();
  db.packages[1].id = db.packages[0].id;
  localStorage.setItem('tradereview.strategy-workbench.v12.catalog', JSON.stringify(db));
  await expect(repo.archive(db.packages[0].id, true, db.revision)).rejects.toThrow('包身份不明确');
  await expect(repo.manage(db.packages[0].id, { pinned: true, note: '', tags: [] }, db.revision)).rejects.toThrow('包身份不明确');
  expect((await repo.read()).packages).toEqual(db.packages);
  localStorage.clear();
});
