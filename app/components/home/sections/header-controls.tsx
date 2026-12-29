'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import type { HomeRequest, NativeCurrency, Scenario } from '../display-contract';
import { EMPTY_FILTERS, type AdditionalFilters, type MockInstrument, type OpenInstrument } from './contracts';
import { accountLabelParts } from '../../../lib/reviews/compact-account-label';

function trap(event:React.KeyboardEvent<HTMLElement>) {
  if(event.key!=='Tab')return;
  const all=Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),[tabindex="0"]'));
  const first=all[0],last=all.at(-1);
  if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}
  else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}
}
export function FilterChips({request,onChange,pending=false}:{request:HomeRequest;pending?:boolean;onChange:(patch:Partial<HomeRequest>)=>void}) {
  const returnFocus = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (pending) return;
    if (document.activeElement === document.body) returnFocus.current?.focus({preventScroll:true});
    returnFocus.current = null;
  }, [pending, request]);
  const f=request.filters??EMPTY_FILTERS;
  const chips=[...f.assetTypes.map(value=>({label:value,remove:()=>({...f,assetTypes:f.assetTypes.filter(v=>v!==value)})})),...(f.openOnly?[{label:'仅看未平仓持仓',remove:()=>({...f,openOnly:false})}]:[]),...(f.review!=='all'?[{label:f.review==='pending'?'待复盘':'已复盘',remove:()=>({...f,review:'all' as const})}]:[]),...(f.nativeCurrency?[{label:`原币 ${f.nativeCurrency}`,remove:()=>{const rest={...f};delete rest.nativeCurrency;return rest;}}]:[])];
  return chips.length ? <div className="hpm-filter-chips" aria-label="已应用附加条件">
    {chips.map(chip => <button key={chip.label} type="button" aria-disabled={pending}
      aria-label={`移除${chip.label}筛选`} onClick={({currentTarget}) => {
        if (pending) return;
        const sibling = currentTarget.nextElementSibling ?? currentTarget.previousElementSibling;
        returnFocus.current = sibling instanceof HTMLElement ? sibling :
          currentTarget.closest('.hp-workspace')?.querySelector<HTMLButtonElement>('.hpm-filter-anchor > button') ?? null;
        onChange({filters:chip.remove()});
      }}><span>{chip.label}<X size={16}/></span></button>)}
  </div> : null;
}
type SearchItem = Pick<MockInstrument,'id'|'name'|'code'|'exchange'|'currency'|'accountId'|'open'> & {assetType:string;identity?:{venue:string;label:string}};
export type SavedSearch={query:string;open:boolean;selectedId?:string;scrollTop?:number};
export function HeaderControls({showNativeCurrency=false,request,accounts,accountOptions=accounts,instruments,pending,error,onChange,onOpenInstrument,scenario='normal',onSearchOpenChange,onSearch,retryInitialRead,capabilities,detailOpen=false,initialSearch,onSearchContextChange}:{showNativeCurrency?:boolean;request:HomeRequest;accounts:{id:string;name:string;fullLabel?:string}[];accountOptions?:{id:string;name:string;fullLabel?:string}[];instruments:SearchItem[];pending:boolean;error:string|null;onChange:(patch:Partial<HomeRequest>)=>void;onOpenInstrument:OpenInstrument;scenario?:Scenario;onSearchOpenChange?:(open:boolean)=>void;onSearch?:(query:string,signal:AbortSignal)=>Promise<SearchItem[]>;retryInitialRead?:()=>void;initialSearch?:SavedSearch;onSearchContextChange?:(value:{query:string;open:boolean})=>void;detailOpen?:boolean;capabilities?:{globalOpenOnly:boolean;review:boolean;assetTypes:boolean;assetTypeValues?:string[];reasons:string[]}}) {
  const [accountOpen,setAccountOpen]=useState(false),[filtersOpen,setFiltersOpen]=useState(false),[searchOpen,setSearchOpen]=useState(false);
  const [draft,setDraft]=useState<AdditionalFilters>(request.filters??EMPTY_FILTERS),[submitted,setSubmitted]=useState<HomeRequest|'failed'|null>(null);
  const [query,setQuery]=useState(''),[debouncedTerm,setTerm]=useState(''),[composing,setComposing]=useState(false),[searchFailed,setSearchFailed]=useState(false);
  const [restored,setRestored]=useState<typeof initialSearch>();
  if(restored!==initialSearch){
    setRestored(initialSearch);
    if(initialSearch){setQuery(initialSearch.query);setTerm(initialSearch.query.trim());setSearchOpen(initialSearch.open);}
  }
  useEffect(()=>{if(initialSearch)onSearchOpenChange?.(initialSearch.open);},[initialSearch,onSearchOpenChange]);
  useEffect(()=>{onSearchContextChange?.({query,open:searchOpen});},[query,searchOpen,onSearchContextChange]);
  const filterRef=useRef<HTMLDivElement>(null),accountRef=useRef<HTMLDivElement>(null),searchRef=useRef<HTMLDivElement>(null), searchInput=useRef<HTMLInputElement>(null);
  const searchButton=useRef<HTMLButtonElement>(null),filterButton=useRef<HTMLButtonElement>(null),accountButton=useRef<HTMLButtonElement>(null);
  // Results are re-created on every read. Only a changed scope or an accepted
  // submission should replace an edit that hasn't been applied.
  const active=request.filters??EMPTY_FILTERS;
  const scope=JSON.stringify([request.market,request.accountId,active.openOnly,active.review,active.nativeCurrency??null,[...active.assetTypes].sort()]);
  const [appliedScope,setAppliedScope]=useState(scope);
  const focusAfterApply=useRef(false);
  const filterError=useRef<HTMLParagraphElement>(null);
  const submitFilters=(reset=false)=>{
    if(pending)return;
    focusAfterApply.current=true;
    setSubmitted(request);
    onChange(reset
      ? {market:'all',accountId:'all',filters:{...EMPTY_FILTERS,assetTypes:[]}}
      : {filters:{...draft,assetTypes:[...draft.assetTypes]}});
  };
  if(appliedScope!==scope||(submitted&&submitted!=='failed'&&submitted!==request&&!pending&&!error)){
    setAppliedScope(scope);setDraft(active);setFiltersOpen(false);setSubmitted(null);
  }else if(submitted&&submitted!=='failed'&&!pending&&error){
    setSubmitted('failed');
  }
  useEffect(()=>{
    if(!focusAfterApply.current||pending)return;
    focusAfterApply.current=false;
    // Returning from a tall filter panel may put the trigger above the viewport.
    (error ? filterError : filterButton).current?.focus();
  },[request.filters,error,pending]);
  useEffect(()=>{
    const close=(e:PointerEvent)=>{
      if(filtersOpen&&filterRef.current&&!filterRef.current.contains(e.target as Node)){
        focusAfterApply.current=false;
        setFiltersOpen(false);
        requestAnimationFrame(()=>{
          if(document.activeElement===document.body)filterButton.current?.focus({preventScroll:true});
        });
      }
      if(accountRef.current&&!accountRef.current.contains(e.target as Node))setAccountOpen(false);
    };
    document.addEventListener('pointerdown',close);
    return()=>document.removeEventListener('pointerdown',close);
  },[filtersOpen]);
  useEffect(()=>{if(!searchOpen)return;searchInput.current?.focus();const previous=document.body.style.overflow;document.body.style.overflow='hidden';return()=>{document.body.style.overflow=previous;};},[searchOpen]);
  useEffect(()=>{if(composing)return;const timer=setTimeout(()=>{setTerm(query.trim());setSearchFailed(scenario==='partial'&&!!query.trim());},300);return()=>clearTimeout(timer);},[query,composing,scenario]);
  const closeSearch=()=>{setComposing(false);setSearchOpen(false);onSearchOpenChange?.(false);requestAnimationFrame(()=>searchButton.current?.focus({preventScroll:true}));};
  const count=active.assetTypes.length+Number(active.openOnly)+Number(active.review!=='all')+Number(!!active.nativeCurrency);
  const [searchRetry,setSearchRetry]=useState(0);
  // Invalidate both remote and local choices immediately, before the next debounced lookup.
  const inputTerm=query.trim();
  const term=!composing&&inputTerm===debouncedTerm?debouncedTerm:'';
  const lookup=useMemo(()=>onSearch&&term&&searchOpen?{onSearch,term,searchRetry}:null,[onSearch,term,searchRetry,searchOpen]);
  const [response,setResponse]=useState<{lookup:NonNullable<typeof lookup>;items:typeof instruments;failed:boolean}>();
  const activeResponse=lookup&&response?.lookup===lookup?response:null;
  const remoteResults=activeResponse?.items;
  const searchLoading=!term||(retryInitialRead?pending:!!lookup&&!activeResponse);
  const lookupFailed=retryInitialRead?!pending:onSearch?activeResponse?.failed:searchFailed;
  const retrySearch=()=>{
    if(retryInitialRead){retryInitialRead();return;}
    setSearchFailed(false);
    setSearchRetry(v=>v+1);
  };
  useEffect(()=>{
    if(!lookup)return;
    const c=new AbortController();
    lookup.onSearch(lookup.term,c.signal).then(items=>{
      if(!c.signal.aborted)setResponse({lookup,items,failed:false});
    }).catch(()=>{
      if(!c.signal.aborted)setResponse({lookup,items:[],failed:true});
    });
    return()=>c.abort();
  },[lookup]);
  const restoredFocus=useRef<typeof initialSearch>(undefined);
  useEffect(()=>{
    if(!initialSearch?.selectedId||restoredFocus.current===initialSearch)return;
    if(!searchOpen||composing||initialSearch.query!==query){
      restoredFocus.current=initialSearch;
      return;
    }
    // A release may still be loading, or a failed lookup may be retried.
    if(!remoteResults?.length)return;
    const target=Array.from(searchRef.current?.querySelectorAll<HTMLElement>('[data-home-object]')??[])
      .find(element=>element.dataset.homeObject===initialSearch.selectedId);
    if(!target)return;
    const list=target.closest('.hpm-search-results');
    if(list){
      if(typeof initialSearch.scrollTop==='number'&&Number.isFinite(initialSearch.scrollTop))list.scrollTop=initialSearch.scrollTop;
      const row=target.getBoundingClientRect(),bounds=list.getBoundingClientRect();
      if(row.top<bounds.top||row.bottom>bounds.bottom)target.scrollIntoView({block:'nearest'});
    }
    target.focus({preventScroll:true});
    restoredFocus.current=initialSearch;
  },[remoteResults,initialSearch,query,searchOpen,composing]);
  const results=onSearch?remoteResults??[]:term?instruments.filter(row=>`${row.name} ${row.code} ${row.exchange}`.toLowerCase().includes(term.toLowerCase())):[];
  const account=accounts.find(a=>a.id===request.accountId)??accounts[0];
  // Keep the identifying part of a duplicate account visible. The complete
  // label is still exposed through the focus hint and aria-label; only the descriptive
  // prefix is allowed to ellipsize in the compact control.
  const accountLabel=(label:string|undefined)=>{
    const parts=accountLabelParts(label??'未知');
    const separator=parts.suffix&&/\s·\s尾号\d+$/u.test(label??'')?' · ':' ';
    return <span className="hpm-account-label"><span className="hpm-account-prefix">{parts.prefix}</span>{parts.suffix&&<span className="hpm-account-suffix">{separator}{parts.suffix}</span>}</span>;
  };
  return <>
    <div className="hpm-header-controls">
      <div className="hpm-account" ref={accountRef} onKeyDown={e=>{
        if(e.key==='Escape'){setAccountOpen(false);accountButton.current?.focus();}
        if(['ArrowDown','ArrowUp','Home','End'].includes(e.key)){
          e.preventDefault();setAccountOpen(true);
          requestAnimationFrame(()=>{
            const options=Array.from(accountRef.current?.querySelectorAll<HTMLElement>('[role=option]')??[]),at=options.indexOf(document.activeElement as HTMLElement);
            const next=e.key==='Home'?0:e.key==='End'?options.length-1:e.key==='ArrowUp'?(at<=0?options.length-1:at-1):(at+1)%options.length;
            options[next]?.focus();
          });
        }
      }}>
        <button ref={accountButton} type="button" className="hpm-account-trigger" aria-label={`实盘账户 · ${account?.fullLabel??account?.name??'未知'}`} aria-haspopup="listbox" aria-expanded={accountOpen} data-account-full-label={account?.fullLabel??account?.name} onClick={()=>{setAccountOpen(v=>!v);setFiltersOpen(false);}}>{accountLabel(account?.name)}<ChevronDown size={16}/></button>
        {accountOpen&&<div className="hpm-account-options" role="listbox" aria-label="选择实盘账户">{accountOptions.map(a=><button type="button" role="option" aria-selected={request.accountId===a.id} key={a.id} aria-label={a.fullLabel??a.name} data-account-full-label={a.fullLabel??a.name} onClick={()=>{setAccountOpen(false);setFiltersOpen(false);if(pending||request.accountId!==a.id)onChange({accountId:a.id});accountButton.current?.focus();}}>{accountLabel(a.name)}{request.accountId===a.id?<Check size={14}/>:<i/>}</button>)}</div>}
      </div>
      <button type="button" className="hpm-icon" ref={searchButton} aria-label="全局标的搜索" onClick={()=>{setSearchOpen(true);onSearchOpenChange?.(true);setFiltersOpen(false);setAccountOpen(false);}}><Search size={18}/></button>
      <div className="hpm-filter-anchor" ref={filterRef} onBlur={e=>{
        if(e.relatedTarget instanceof Node&&!e.currentTarget.contains(e.relatedTarget)){
          focusAfterApply.current=false;
          setFiltersOpen(false);
        }
      }} onKeyDown={e=>{if(e.key==='Escape'&&filtersOpen){e.stopPropagation();focusAfterApply.current=false;setFiltersOpen(false);filterButton.current?.focus();}}}>
        <button type="button" className="hpm-icon" ref={filterButton} aria-label="附加筛选" aria-haspopup="dialog" aria-expanded={filtersOpen} onClick={()=>{focusAfterApply.current=false;setFiltersOpen(v=>!v);setAccountOpen(false);}}><svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h18l-7 8v8l-4-2v-6z" fill="none" stroke="currentColor" strokeWidth="1.5"/></svg>{count>0&&<span className="hpm-filter-count">{count}</span>}</button>
        <div className="hpm-filter-panel" hidden={!filtersOpen} inert={!filtersOpen} role="dialog" aria-label="附加筛选">
          <fieldset><legend>标的类别</legend>{['股票','ETF','基金'].map(type=><label key={type} title={capabilities?.assetTypeValues&&!capabilities.assetTypeValues.includes(type)?'该分类暂无来源定义，暂不可用':undefined}><input type="checkbox" disabled={!!capabilities&&(!capabilities.assetTypes||!!capabilities.assetTypeValues&&!capabilities.assetTypeValues.includes(type))} checked={draft.assetTypes.includes(type)} onChange={e=>setDraft({...draft,assetTypes:e.target.checked?[...draft.assetTypes,type]:draft.assetTypes.filter(v=>v!==type)})}/>{type}</label>)}{capabilities?.assetTypeValues&&!capabilities.assetTypeValues.includes('基金')&&<p>基金分类暂无来源定义，暂不可用</p>}</fieldset>
          {showNativeCurrency&&<label className="hpm-filter-select">
            <span>原币</span>
            <select aria-label="交易室币种筛选" value={draft.nativeCurrency??''} onChange={e=>{
              if(!pending)setDraft({...draft,nativeCurrency:(e.target.value||undefined) as NativeCurrency|undefined});
            }}>
              <option value="">全部币种</option>
              <option value="CNY">CNY</option>
              <option value="USD">USD</option>
              <option value="HKD">HKD</option>
            </select>
            <ChevronDown aria-hidden="true" size={16}/>
          </label>}
          <fieldset><legend>持仓范围</legend><label><input type="checkbox" disabled={capabilities&&!capabilities.globalOpenOnly} checked={draft.openOnly} onChange={e=>setDraft({...draft,openOnly:e.target.checked})}/>仅看未平仓持仓</label></fieldset>
          <fieldset><legend>是否待复盘</legend>{(['pending','done'] as const).map(value=><label key={value}><input type="checkbox" disabled={capabilities&&!capabilities.review} checked={draft.review==='all'||draft.review===value} onChange={e=>setDraft({...draft,review:e.target.checked?'all':value==='pending'?'done':'pending'})}/>{value==='pending'?'待复盘':'已复盘'}</label>)}</fieldset>
          {capabilities&&(!capabilities.assetTypes||!capabilities.review||!capabilities.globalOpenOnly)&&<p>{capabilities.reasons.join("；")||"部分筛选缺少来源证据，暂不可用"}</p>}{error&&submitted&&<p ref={filterError} tabIndex={0} role="alert" className="hpm-error">筛选未应用，原结果已保留。{error}</p>}
          <div className="hpm-filter-actions">
            <button type="button" className="hpm-primary" aria-disabled={pending} aria-label="应用筛选" onClick={()=>submitFilters()}>应用</button>
            <button type="button" aria-disabled={pending} onClick={()=>{if(!pending)setDraft({...EMPTY_FILTERS,assetTypes:[]});}}>清除附加条件</button>
          </div>
          <button type="button" className="hpm-filter-reset" aria-disabled={pending} onClick={()=>submitFilters(true)}>恢复全部默认</button>
        </div>
      </div>
    </div>
    {searchOpen&&createPortal(<div className="hp-preview hpm-search-backdrop" inert={detailOpen} aria-hidden={detailOpen||undefined} onPointerDown={e=>{if(e.target===e.currentTarget)closeSearch();}}><div ref={searchRef} role="dialog" aria-modal="true" aria-label="全局标的搜索" className="hpm-search-dialog" onKeyDown={e=>{
      if(composing||e.nativeEvent.isComposing||e.nativeEvent.keyCode===229)return;
      trap(e);
      if(e.key==='Escape'){e.preventDefault();closeSearch();}
      if(e.key==='ArrowDown'||e.key==='ArrowUp'){
        e.preventDefault();const options=Array.from(searchRef.current?.querySelectorAll<HTMLButtonElement>('.hpm-search-result')??[]),at=options.indexOf(document.activeElement as HTMLButtonElement);
        const next=e.key==='ArrowDown'?(at+1)%options.length:at<=0?options.length-1:at-1;options[next]?.focus();options[next]?.scrollIntoView({block:'nearest'});
      }
      if(e.key==='Enter'&&e.target===searchInput.current){e.preventDefault();searchRef.current?.querySelector<HTMLButtonElement>('.hpm-search-result')?.click();}
    }}>
      <header><h2>找到标的</h2><button type="button" className="hpm-icon" aria-label="关闭全局搜索" onClick={closeSearch}><X size={16}/></button></header>
      <label className="hpm-search-input"><Search size={18}/><input ref={searchInput} type="search" aria-label="搜索全部标的" placeholder="搜索名称、代码或交易所" value={query} onChange={e=>setQuery(e.target.value)} onCompositionStart={()=>setComposing(true)} onCompositionEnd={e=>{setComposing(false);setQuery(e.currentTarget.value);}}/>{query&&<button type="button" aria-label="清除全局搜索" onClick={()=>{setQuery('');setTerm('');searchInput.current?.focus();}}><X size={16}/></button>}</label>
      <div className="hpm-search-results" aria-live="polite">{!inputTerm?<p>输入名称或代码查找标的</p>:searchLoading?<p>正在搜索…</p>:lookupFailed?<div className="hpm-search-state" role="alert">暂时无法读取标的<button type="button" onClick={retrySearch}>重试搜索</button></div>:!results.length?<p>没有匹配的标的</p>:results.map(row=><button type="button" key={row.id} data-home-object={row.id} className="hpm-search-result" aria-label={`${row.name} ${row.code} ${row.exchange} ${row.currency} ${row.assetType} ${row.open?'未平仓':'已平仓'}${row.identity?' · '+row.identity.venue:''}${accounts.find(a=>a.id===row.accountId)?.fullLabel?' · '+accounts.find(a=>a.id===row.accountId)?.fullLabel:''}`} onClick={e=>onOpenInstrument(row.id,e.currentTarget)}><span><strong>{row.name}</strong><small>{row.identity?.label??`${row.exchange}:${row.code}`}</small></span><span>{row.currency} · {row.assetType}<small title={accounts.find(a=>a.id===row.accountId)?.fullLabel}>{row.open?'未平仓':'已平仓'} · {accounts.find(a=>a.id===row.accountId)?.name??row.accountId}</small></span></button>)}</div>
      <p className="hpm-search-hint">输入框内 × 清空查询 · 关闭退出搜索 · ↑ ↓ 选择 · Enter 查看 · Esc 关闭</p>
    </div></div>,document.body)}
  </>;
}
