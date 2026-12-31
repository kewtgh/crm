"use client";

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, createContext, useContext } from "react";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Search,
  X,
} from "lucide-react";
import { createPortal } from "react-dom";
const subscribeToClient=()=>()=>{};
const clientSnapshot=()=>true;
const serverSnapshot=()=>false;
const ModalDepth=createContext(0);
const bodyLocks=new Set<symbol>();let originalOverflow='';
function lockBody(){const token=Symbol();if(!bodyLocks.size)originalOverflow=document.body.style.overflow;bodyLocks.add(token);document.body.style.overflow='hidden';return()=>{bodyLocks.delete(token);if(!bodyLocks.size)document.body.style.overflow=originalOverflow;};}
const modalLayers=new Set<HTMLElement>();
function syncModalLayers(){const layers=[...modalLayers].sort((a,b)=>Number(a.dataset.modalDepth??0)-Number(b.dataset.modalDepth??0));const top=layers.at(-1);for(const element of layers){element.inert=element!==top;if(element===top)element.removeAttribute('aria-hidden');else element.setAttribute('aria-hidden','true');}}
function registerModal(element:HTMLElement|null){if(!element)return()=>{};modalLayers.add(element);syncModalLayers();return()=>{modalLayers.delete(element);element.inert=false;element.removeAttribute('aria-hidden');syncModalLayers();};}
function topModal(){return Array.from(document.querySelectorAll<HTMLElement>('[aria-modal="true"]:not([inert])')).sort((a,b)=>Number(a.dataset.modalDepth??0)-Number(b.dataset.modalDepth??0)).at(-1);}
function restoreModalFocus(previous:HTMLElement|null){queueMicrotask(()=>{const top=topModal();const target=top?(previous?.isConnected&&top.contains(previous)?previous:top.querySelector<HTMLElement>('button:not([disabled]),input:not([disabled]),[tabindex="0"]')):previous?.isConnected?previous:null;target?.focus();});}

import { useI18n } from "./i18n-provider";

export function StatusBadge({ tone = "gray", children }: { tone?: string; children: React.ReactNode }) {
  return <span className={`status-badge ${tone}`}><i aria-hidden="true"/>{children}</span>;
}

export function ProgressBar({ value, label }: { value: number; label?: string }) {
  const normalized=Number.isFinite(value)?Math.min(100,Math.max(0,value)):0;
  const renderedLabel=label??`${Math.round(normalized)}%`;
  return (
    <span className="progress-with-label" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(normalized)} aria-label={renderedLabel}>
      <span className="progress-track" aria-hidden="true"><span style={{ width: `${normalized}%` }} /></span>
      {renderedLabel}
    </span>
  );
}

export function SearchField({ value, onChange, placeholder, compact = false }: { value: string; onChange: (value: string) => void; placeholder: string; compact?: boolean }) {
  const { t } = useI18n();
  return (
    <label className={`search-field ${compact ? "compact" : ""}`}>
      <Search size={17} aria-hidden="true"/>
      <input value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} aria-label={placeholder} />
      {value && <button type="button" onClick={() => onChange("")} aria-label={t("common.clearSearch")}><X size={15} /></button>}
    </label>
  );
}

export const PAGE_SIZE_OPTIONS = [10, 20, 50] as const;

export function Pagination({
  page,
  totalPages,
  total,
  pageSize,
  onPage,
  onPageSize,
  pageSizeOptions = PAGE_SIZE_OPTIONS,
}: {
  page: number;
  totalPages: number;
  total: number;
  pageSize: number;
  onPage: (page: number) => void;
  pageSizeOptions?: readonly number[];
  onPageSize?: (pageSize: number) => void;
}) {
  const { t } = useI18n();
  const pages = [...new Set([1,page-1,page,page+1,totalPages].filter(value=>value>=1&&value<=totalPages))].sort((a,b)=>a-b);
  return (
    <nav className="pagination" aria-label={t("common.pagination")}>
      <div className="pagination-summary">
        <span>{t("common.paginationSummary",{total,pageSize})}</span>
        {onPageSize && <label>
          <span>{t("common.pageSize")}</span>
          <select value={pageSize} onChange={(event) => onPageSize(Number(event.target.value))}>
            {pageSizeOptions.map((value) => <option value={value} key={value}>{value}</option>)}
          </select>
        </label>}
      </div>
      {totalPages > 1 && <div className="pagination-pages">
        <button type="button" onClick={() => onPage(page - 1)} disabled={page <= 1} aria-label={t("common.previousPage")}><ChevronLeft size={16} /></button>
        {pages.map((value, index) => (
          <span key={value} className="page-number-wrap">
            {index > 0 && pages[index - 1] !== value - 1 ? <i>…</i> : null}
            <button type="button" className={value === page ? "active" : ""} onClick={() => onPage(value)} aria-current={value === page ? "page" : undefined}>{value}</button>
          </span>
        ))}
        <button type="button" onClick={() => onPage(page + 1)} disabled={page >= totalPages} aria-label={t("common.nextPage")}><ChevronRight size={16} /></button>
      </div>}
    </nav>
  );
}

export type SelectOption = { value: string; label: string; detail?: string };

export function SearchableSelect({ label, options, value, valueLabel, onChange, placeholder, onSearch, loading = false, required = false, actions, resultsFooter }: { label: string; options: SelectOption[]; value?: string; valueLabel?: string; onChange: (value: string) => void; placeholder?: string; onSearch?: (query: string) => void; loading?: boolean; required?: boolean; actions?: React.ReactNode; resultsFooter?: React.ReactNode }) {
  const { t } = useI18n();
  const resolvedPlaceholder = placeholder ?? t("common.select");
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [selectedOption, setSelectedOption] = useState<SelectOption | undefined>();
  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const returnToTrigger = useRef(false);
  const searchRef=useRef<HTMLInputElement>(null);
  const optionRefs=useRef<Array<HTMLButtonElement|null>>([]);
  const listboxId = useId();
  const selected = value && valueLabel !== undefined ? {value,label:valueLabel}
    : options.find((option) => option.value === value) ?? (selectedOption?.value===value?selectedOption:undefined);
  const filtered = useMemo(() => onSearch ? options : options.filter((option) => `${option.label} ${option.detail ?? ""}`.toLowerCase().includes(search.toLowerCase())), [options, search, onSearch]);
  const highlighted = Math.max(0, Math.min(activeIndex, filtered.length - 1));
  const searchCallback = useRef(onSearch);
  useEffect(()=>{searchCallback.current=onSearch;},[onSearch]);
  const changeSearch = (next: string) => {
    setSearch(next);
    setActiveIndex(0);
    if (!next) searchCallback.current?.("");
  };
  const openOptions = () => {
    // Start the initial refresh before exposing results from the previous opening.
    changeSearch("");
    setOpen(true);
  };
  const choose = (nextValue: string) => {
    setSelectedOption(options.find(option=>option.value===nextValue));
    returnToTrigger.current = true;
    onChange(nextValue);
    setOpen(false);
    setSearch("");
  };
  useLayoutEffect(() => {
    // Selecting a value can add adjacent actions and replace the trigger node.
    if (open || !returnToTrigger.current) return;
    returnToTrigger.current = false;
    triggerRef.current?.focus({preventScroll:true});
  }, [open]);
  useEffect(() => {
    const close = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);
  useEffect(() => {
    if (!open) return;
    window.requestAnimationFrame(() => searchRef.current?.focus());
  }, [open]);
  useEffect(()=>{
    const option=optionRefs.current[highlighted],list=option?.parentElement;
    if(!open||!option||!list)return;
    const item=option.getBoundingClientRect(),viewport=list.getBoundingClientRect();
    if(item.top<viewport.top)list.scrollTop+=item.top-viewport.top;
    else if(item.bottom>viewport.bottom)list.scrollTop+=item.bottom-viewport.bottom;
  },[highlighted,filtered,open]);
  useEffect(() => {
    if (!open || !search || !searchCallback.current) return;
    const timer = window.setTimeout(() => searchCallback.current?.(search), 120);
    return () => window.clearTimeout(timer);
  }, [open, search]);
  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.target instanceof Element && event.target.closest(".select-adjacent-actions")) return;
    if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
      return;
    }
    if (event.target instanceof Element && event.target.closest(".select-result-actions")) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) { openOptions(); return; }
      if (!filtered.length) return;
      const direction = event.key === "ArrowDown" ? 1 : -1;
      setActiveIndex((highlighted + direction + filtered.length) % filtered.length);
      return;
    }
    if((event.key==="Home"||event.key==="End")&&open&&filtered.length&&!(event.target instanceof HTMLInputElement)){
      event.preventDefault();setActiveIndex(event.key==="Home"?0:filtered.length-1);return;
    }
    if (event.key === "Enter" && !event.nativeEvent.isComposing && open && filtered[highlighted]) {
      event.preventDefault();
      choose(filtered[highlighted].value);
    }
  };
  const trigger = <button ref={triggerRef} type="button" aria-label={label} className="select-trigger" onClick={() => open ? setOpen(false) : openOptions()} aria-expanded={open} aria-haspopup="listbox" aria-controls={listboxId}>
    <span className={selected ? "" : "placeholder"}>{selected?.label ?? resolvedPlaceholder}</span><ChevronDown size={17}/>
  </button>;
  return (
    <div className="select-field" ref={ref} onKeyDown={handleKeyDown} onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node|null)){setOpen(false);setSearch("");}}}>
      <span className="select-label">{label}{required&&<span className="required-indicator" aria-label={t("input.required")}> *</span>}</span>
      {actions ? <div className="select-control-row">{trigger}<div className="select-adjacent-actions" onFocus={()=>setOpen(false)}>{actions}</div></div> : trigger}
      {open && (
        <div className="select-popover">
          <label className="search-field compact">
            <Search size={17}/>
            <input ref={searchRef} role="combobox" aria-required={required||undefined} aria-label={label} aria-autocomplete="list" aria-expanded="true" aria-controls={listboxId} aria-activedescendant={filtered[highlighted]?`${listboxId}-${highlighted}`:undefined} value={search} onChange={event=>changeSearch(event.target.value)} placeholder={t("common.typeToSearch")}/>
            {search&&<button type="button" onClick={()=>changeSearch("")} aria-label={t("common.clearSearch")}><X size={15}/></button>}
          </label>
          <div className="select-options" id={listboxId} role="listbox" aria-label={label}>
            {filtered.map((option, index) => (
              <button ref={element=>{optionRefs.current[index]=element;}} id={`${listboxId}-${index}`} key={option.value} type="button" tabIndex={-1} className={index === highlighted ? "active" : ""} onPointerDown={event=>event.preventDefault()} onClick={() => choose(option.value)} role="option" aria-selected={option.value === value}>
                <span><b>{option.label}</b>{option.detail && <small>{option.detail}</small>}</span>
                {option.value === value ? <Check size={16} /> : null}
              </button>
            ))}
            {loading && <p className="select-empty" role="status">{t("common.loading")}</p>}
            {!loading && !filtered.length && <p className="select-empty">{t("common.noOptions")}</p>}
          </div>
          {resultsFooter && <div className="select-result-actions">{resultsFooter}</div>}
        </div>
      )}
    </div>
  );
}

export function InlineMessage({ type, children }: { type: "error" | "success" | "warning" | "info"; children: React.ReactNode }) {
  return <div className={`inline-message ${type}`} role={type === "error" ? "alert" : "status"}>{type === "error" || type === "warning" ? <CircleAlert size={17} /> : <Check size={17} />}<span>{children}</span></div>;
}

export function Toast({ message, onClose }: { message: string; onClose: () => void }) {
  useEffect(() => { const timer = window.setTimeout(onClose, 3200); return () => window.clearTimeout(timer); }, [onClose]);
  const { t } = useI18n();
  return <div className="toast" role="status"><span className="toast-check"><Check size={15} /></span><span>{message}</span><button type="button" aria-label={t("common.close")} onClick={onClose}><X size={15} /></button></div>;
}

export function ConfirmDialog({
  title,
  description,
  confirmLabel,
  pending = false,
  tone = "danger",
  onConfirm,
  onClose,
}: {
  title: string;
  description: string;
  confirmLabel: string;
  pending?: boolean;
  tone?: "danger" | "primary";
  onConfirm: () => void;
  onClose: () => void;
}) {
  const {t}=useI18n();
  const ready=useSyncExternalStore(subscribeToClient,clientSnapshot,serverSnapshot),depth=useContext(ModalDepth);
  const titleId=useId();
  const descriptionId=useId();
  const dialogRef=useRef<HTMLDivElement>(null);
  const cancelRef=useRef<HTMLButtonElement>(null);
  const previousFocus=useRef<HTMLElement|null>(null);
  const closeRef=useRef(onClose);
  const pendingRef=useRef(pending);
  useEffect(()=>{closeRef.current=onClose;pendingRef.current=pending;},[onClose,pending]);
  useEffect(()=>{
    if(!ready)return;
    previousFocus.current=document.activeElement instanceof HTMLElement?document.activeElement:null;
    const unlockBody=lockBody();
    const unregisterModal=registerModal(dialogRef.current);
    document.body.style.overflow="hidden";
    const frame=window.requestAnimationFrame(()=>{if(topModal()===dialogRef.current)cancelRef.current?.focus();});
    const key=(event:KeyboardEvent)=>{
      if(event.defaultPrevented||dialogRef.current?.inert||topModal()!==dialogRef.current)return;
      if(event.key==="Escape"&&!pendingRef.current){event.preventDefault();event.stopPropagation();closeRef.current();return;}
      if(event.key!=="Tab"||!dialogRef.current)return;
      const focusable=Array.from(dialogRef.current.querySelectorAll<HTMLElement>("button:not([disabled]),[tabindex]:not([tabindex='-1'])"));
      if(!focusable.length){event.preventDefault();return;}
      const first=focusable[0],last=focusable[focusable.length-1];
      if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}
      else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}
    };
    document.addEventListener("keydown",key,true);
    return()=>{window.cancelAnimationFrame(frame);document.removeEventListener("keydown",key,true);unlockBody();unregisterModal();restoreModalFocus(previousFocus.current);};
  },[ready,depth]);
  return ready?createPortal(<ModalDepth.Provider value={depth+1}>
    <button style={{zIndex:119+depth*100}} className="confirm-overlay" type="button" tabIndex={-1} disabled={pending} aria-hidden="true" aria-label={t("common.cancel")} onClick={onClose}/>
    <div ref={dialogRef} data-modal-depth={depth} style={{zIndex:120+depth*100}} className="confirm-dialog surface" role="alertdialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={descriptionId}>
      <div><CircleAlert size={22}/><h2 id={titleId}>{title}</h2></div>
      <p id={descriptionId}>{description}</p>
      <div className="drawer-actions">
        <button ref={cancelRef} className="secondary-button" type="button" disabled={pending} onClick={onClose}>{t("common.cancel")}</button>
        <button className={tone==="danger"?"danger-button":"primary-button"} type="button" disabled={pending} aria-busy={pending} onClick={onConfirm}>{pending?t("common.processing"):confirmLabel}</button>
      </div>
    </div>
  </ModalDepth.Provider>,document.body):null;
}

export function AccessibleDrawer({
  title,
  eyebrow,
  description,
  pending = false,
  guardChanges = false,
  dirty: suppliedDirty = false,
  onClose,
  children,
}: {
  title: string;
  eyebrow?: string;
  description?: string;
  pending?: boolean;
  guardChanges?: boolean;
  dirty?: boolean;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const { t } = useI18n();
  const ready=useSyncExternalStore(subscribeToClient,clientSnapshot,serverSnapshot),depth=useContext(ModalDepth);
  const [changed,setChanged]=useState(false),[discard,setDiscard]=useState(false);
  const dirty=guardChanges&&(changed||suppliedDirty);
  const requestClose=()=>{if(pending)return;if(dirty)setDiscard(true);else onClose();};
  useEffect(()=>{if(!dirty)return;const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue="";};window.addEventListener("beforeunload",warn);return()=>window.removeEventListener("beforeunload",warn);},[dirty]);
  const titleId = useId();
  const descriptionId = useId();
  const drawerRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  const pendingRef = useRef(pending);
  useEffect(() => {
    onCloseRef.current = requestClose;
    pendingRef.current = pending;
  });
  useEffect(() => {
    if(!ready)return;
    const unregisterModal=registerModal(drawerRef.current);
    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const unlockBody=lockBody();
    document.body.style.overflow = "hidden";
    const frame = window.requestAnimationFrame(() => {
      if(topModal()!==drawerRef.current)return;
        const preferred = drawerRef.current?.querySelector<HTMLElement>(
        "input:not([type='hidden']):not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])",
      );
      (preferred ?? closeRef.current)?.focus();
    });
    const handleKeyDown = (event: KeyboardEvent) => {
      if(event.defaultPrevented||drawerRef.current?.inert||topModal()!==drawerRef.current)return;
      if (event.key === "Escape" && !pendingRef.current) {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab" || !drawerRef.current) return;
      const focusable = Array.from(drawerRef.current.querySelectorAll<HTMLElement>(
        "a[href], button:not([disabled]), input:not([type='hidden']):not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])",
      )).filter((element) => element.getClientRects().length&&!element.closest("[hidden],[inert]"));
      if (!focusable.length) {
        event.preventDefault();
        closeRef.current?.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener("keydown", handleKeyDown);
      unlockBody();
      unregisterModal();
      restoreModalFocus(previousFocus.current);
    };
  }, [ready,depth]);
  return ready?createPortal(<ModalDepth.Provider value={depth+1}>
    <button style={{zIndex:65+depth*100}} className="drawer-overlay" type="button" tabIndex={-1} aria-hidden="true" aria-label={t("common.close")} disabled={pending} onClick={requestClose}/>
    <aside
      ref={drawerRef}
      data-modal-depth={depth} style={{zIndex:70+depth*100}}
      onChangeCapture={event=>{if(guardChanges&&(event.target as HTMLElement).closest('[role="dialog"]')===drawerRef.current)setChanged(true);}}
      onInputCapture={event=>{if(guardChanges&&(event.target as HTMLElement).closest('[role="dialog"]')===drawerRef.current)setChanged(true);}}
      onClickCapture={event=>{const target=event.target as HTMLElement;if(target.closest('[role="dialog"]')!==drawerRef.current)return;if(target.closest("[data-drawer-dismiss]")){event.preventDefault();event.stopPropagation();requestClose();}else if(guardChanges&&target.closest('[role="option"]'))setChanged(true);}}
      className="record-drawer editor-dialog"
      role="dialog"
      aria-modal="true"
      aria-busy={pending}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
    >
      <div className="drawer-heading">
        <div>
          {eyebrow && <p className="eyebrow">{eyebrow}</p>}
          <h2 id={titleId}>{title}</h2>
          {description && <p id={descriptionId}>{description}</p>}
        </div>
        <button ref={closeRef} className="icon-button" type="button" disabled={pending} aria-label={t("common.close")} onClick={requestClose}><X size={20}/></button>
      </div>
      {children}
    </aside>
    {discard&&<ConfirmDialog title={t("flow.unsavedTitle")} description={t("flow.unsavedHelp")} confirmLabel={t("flow.discard")} onClose={()=>setDiscard(false)} onConfirm={()=>{setDiscard(false);onClose();}}/>}
  </ModalDepth.Provider>,document.body):null;
}
