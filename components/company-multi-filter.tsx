"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Check, Filter, MapPin, Search, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { companyProspection, type CompanyWithProspection } from "@/lib/crm/company-queue";
import { PROSPECTION_STATUSES } from "@/lib/crm/prospection";
import {
  COMPANY_FILTER_LABELS,
  activeCompanyFilterCount,
  companyPropertyValues,
  isCompanyLocationFilter,
  type CompanyFilterKey,
  type CompanyFilters,
} from "@/lib/company-multi-filters";

type Company = CompanyWithProspection & { id: string; properties: Record<string, string | null | undefined> };
type Owner = { id: string; firstName?: string; lastName?: string; email?: string };
type Option = { value: string; label: string; count: number };

type Props = {
  companies: Company[];
  owners: Owner[];
  value: CompanyFilters;
  onChange: (filters: CompanyFilters) => void;
};

const FILTER_ORDER: CompanyFilterKey[] = [
  "zip",
  "city",
  "state",
  "country",
  "industry",
  "fleetSize",
  "owner",
  "stage",
  "prospectionStatus",
];

function statusRank(status: string) {
  const rank = (PROSPECTION_STATUSES as readonly string[]).indexOf(status);
  return rank === -1 ? PROSPECTION_STATUSES.length : rank;
}

function ownerLabel(owner: Owner) {
  return [owner.firstName, owner.lastName].filter(Boolean).join(" ") || owner.email || owner.id;
}

function normalizeSearch(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("fr-FR")
    .trim();
}

export function CompanyMultiFilter({ companies, owners, value, onChange }: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [activeKey, setActiveKey] = useState<CompanyFilterKey | null>(null);
  const [search, setSearch] = useState("");
  const activeCount = activeCompanyFilterCount(value);
  const ownerNames = useMemo(() => new Map(owners.map(owner => [owner.id, ownerLabel(owner)])), [owners]);

  useEffect(() => {
    function closeOnOutside(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
        setActiveKey(null);
        setSearch("");
      }
    }
    document.addEventListener("mousedown", closeOnOutside);
    return () => document.removeEventListener("mousedown", closeOnOutside);
  }, []);

  // The status of each company, read once by the status module.
  const statuses = useMemo(() => companies.map(company => companyProspection(company).statut), [companies]);

  const optionsByKey = useMemo(() => {
    const result = {} as Record<CompanyFilterKey, Option[]>;
    for (const key of FILTER_ORDER) {
      const counts = new Map<string, number>();
      // The status filter always offers the 6 statuses, even those nobody has yet.
      if (key === "stage") for (const status of PROSPECTION_STATUSES) counts.set(status, 0);
      companies.forEach((company, position) => {
        const uniqueValues = [...new Set(companyPropertyValues(company.properties, key, statuses[position]).map(item => String(item || "").trim()).filter(Boolean))];
        for (const item of uniqueValues) counts.set(item, (counts.get(item) || 0) + 1);
      });
      for (const selected of value[key] || []) {
        if (!counts.has(selected)) counts.set(selected, 0);
      }
      result[key] = [...counts.entries()]
        .map(([optionValue, count]) => ({
          value: optionValue,
          label: key === "owner" ? ownerNames.get(optionValue) || optionValue : optionValue,
          count,
        }))
        // Statuses keep the order of the process, the other lists are alphabetical.
        .sort((a, b) => key === "stage"
          ? statusRank(a.value) - statusRank(b.value)
          : a.label.localeCompare(b.label, "fr", { numeric: true, sensitivity: "base" }));
    }
    return result;
  }, [companies, statuses, ownerNames, value]);

  const currentOptions = activeKey ? optionsByKey[activeKey] : [];
  const selectedValues = activeKey ? value[activeKey] || [] : [];
  const searchNeedle = normalizeSearch(search);
  const visibleOptions = currentOptions.filter(option => normalizeSearch(option.label).includes(searchNeedle));
  const canUseTypedLocation = Boolean(activeKey && isCompanyLocationFilter(activeKey) && search.trim())
    && !currentOptions.some(option => normalizeSearch(option.value) === searchNeedle);

  function displayLabel(key: CompanyFilterKey, optionValue: string) {
    if (key === "owner") return ownerNames.get(optionValue) || optionValue;
    return optionValue;
  }

  function setValues(key: CompanyFilterKey, values: string[]) {
    const next: CompanyFilters = { ...value };
    if (values.length) next[key] = values;
    else delete next[key];
    onChange(next);
  }

  function toggleValue(key: CompanyFilterKey, optionValue: string) {
    const current = value[key] || [];
    setValues(key, current.includes(optionValue)
      ? current.filter(item => item !== optionValue)
      : [...current, optionValue]);
  }

  function addTypedLocation() {
    if (!activeKey || !isCompanyLocationFilter(activeKey)) return;
    const typed = search.trim();
    if (!typed) return;
    const current = value[activeKey] || [];
    if (!current.some(item => normalizeSearch(item) === normalizeSearch(typed))) {
      setValues(activeKey, [...current, typed]);
    }
    setSearch("");
  }

  function clearAll() {
    onChange({});
    setActiveKey(null);
    setSearch("");
  }

  function openKey(key: CompanyFilterKey) {
    setActiveKey(key);
    setSearch("");
  }

  return (
    <div ref={rootRef} className="relative flex flex-wrap items-center gap-1.5">
      <Button
        type="button"
        variant={activeCount ? "secondary" : "outline"}
        size="sm"
        className="h-9 gap-1.5 rounded-[6px] text-xs! font-semibold!"
        onClick={() => { setOpen(current => !current); setActiveKey(null); setSearch(""); }}
      >
        <Filter size={14} /> Filtres
        {activeCount ? <Badge variant="outline" className="ml-0.5 h-5 min-w-5 px-1.5 text-[10px]">{activeCount}</Badge> : null}
      </Button>

      {FILTER_ORDER.filter(key => value[key]?.length).map(key => {
        const selected = value[key] || [];
        const first = selected[0];
        return (
          <button
            type="button"
            key={key}
            onClick={() => { setOpen(true); openKey(key); }}
            className="inline-flex h-9 max-w-[240px] items-center gap-1.5 rounded-md border border-primary/20 bg-primary/[0.04] px-2.5 text-[11px] font-medium text-primary hover:bg-primary/[0.07]"
          >
            <span className="truncate"><strong>{COMPANY_FILTER_LABELS[key]}</strong> · {displayLabel(key, first)}{selected.length > 1 ? ` +${selected.length - 1}` : ""}</span>
            <X size={12} className="shrink-0" onClick={event => { event.stopPropagation(); setValues(key, []); }} />
          </button>
        );
      })}

      {activeCount > 1 ? <Button type="button" variant="ghost" size="sm" className="h-8 px-2 text-[11px] text-muted-foreground" onClick={clearAll}>Effacer tout</Button> : null}

      {open ? (
        <div className="absolute left-0 top-[calc(100%+6px)] z-[80] w-[390px] overflow-hidden rounded-2xl border border-border bg-popover shadow-xl">
          {activeKey ? (
            <>
              <div className="flex items-center gap-2 border-b border-border px-3 py-3">
                <button type="button" onClick={() => { setActiveKey(null); setSearch(""); }} className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"><ArrowLeft size={16} /></button>
                <div className="font-semibold">{COMPANY_FILTER_LABELS[activeKey]}</div>
                <button
                  type="button"
                  className="ml-auto text-xs font-medium text-primary hover:underline"
                  onClick={() => setValues(activeKey, selectedValues.length === currentOptions.length ? [] : currentOptions.map(option => option.value))}
                >
                  {selectedValues.length === currentOptions.length && currentOptions.length ? "Tout désélectionner" : "Tout sélectionner"}
                </button>
              </div>
              <div className="p-3 pb-2">
                <div className="relative">
                  <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    autoFocus
                    value={search}
                    onChange={event => setSearch(event.target.value)}
                    onKeyDown={event => {
                      if (event.key === "Enter" && canUseTypedLocation) {
                        event.preventDefault();
                        addTypedLocation();
                      }
                    }}
                    placeholder={isCompanyLocationFilter(activeKey) ? "Rechercher ou saisir une localisation…" : "Rechercher…"}
                    className="h-10 pl-9"
                  />
                </div>
                {isCompanyLocationFilter(activeKey) ? <div className="mt-1.5 flex items-center gap-1 text-[10px] text-muted-foreground"><MapPin size={11} /> La recherche accepte aussi une valeur partielle : ville, région, pays ou code postal.</div> : null}
              </div>
              <div className="max-h-[330px] overflow-y-auto px-2 pb-2 minari-scrollbar">
                {canUseTypedLocation ? (
                  <button type="button" onClick={addTypedLocation} className="mb-1 flex w-full items-center gap-3 rounded-lg border border-primary/20 bg-primary/[0.035] px-2.5 py-2.5 text-left text-sm hover:bg-primary/[0.06]">
                    <span className="flex size-5 shrink-0 items-center justify-center rounded border border-primary/30 bg-background"><MapPin size={12} className="text-primary" /></span>
                    <span className="min-w-0 flex-1">Filtrer sur <strong>“{search.trim()}”</strong></span>
                  </button>
                ) : null}
                {visibleOptions.map(option => {
                  const checked = selectedValues.includes(option.value);
                  return (
                    <button type="button" key={option.value} onClick={() => toggleValue(activeKey, option.value)} className="flex w-full items-center gap-3 rounded-lg px-2.5 py-2.5 text-left text-sm hover:bg-muted/70">
                      <span className={`flex size-5 shrink-0 items-center justify-center rounded border ${checked ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background"}`}>{checked ? <Check size={13} /> : null}</span>
                      <span className="min-w-0 flex-1 truncate">{option.label}</span>
                      <span className="text-[10px] tabular-nums text-muted-foreground">{option.count}</span>
                    </button>
                  );
                })}
                {!visibleOptions.length && !canUseTypedLocation ? <div className="px-3 py-8 text-center text-xs text-muted-foreground">Aucune valeur disponible dans les données enregistrées.</div> : null}
              </div>
            </>
          ) : (
            <>
              <div className="flex items-center justify-between border-b border-border px-4 py-3">
                <div><div className="font-semibold">Ajouter des filtres Entreprises</div><div className="mt-0.5 text-[10px] text-muted-foreground">Plusieurs valeurs = OU. Plusieurs critères = ET.</div></div>
                {activeCount ? <button type="button" className="text-xs font-medium text-primary hover:underline" onClick={clearAll}>Réinitialiser</button> : null}
              </div>
              <div className="max-h-[430px] overflow-y-auto p-2 minari-scrollbar">
                {FILTER_ORDER.map(key => {
                  const selected = value[key]?.length || 0;
                  const options = optionsByKey[key]?.length || 0;
                  return (
                    <button type="button" key={key} onClick={() => openKey(key)} className="flex w-full items-center rounded-lg px-3 py-2.5 text-left hover:bg-muted/70">
                      <div className="min-w-0 flex-1"><div className="flex items-center gap-1.5 text-sm font-medium">{isCompanyLocationFilter(key) ? <MapPin size={12} className="text-primary" /> : null}{COMPANY_FILTER_LABELS[key]}</div><div className="text-[10px] text-muted-foreground">{options} valeur{options > 1 ? "s" : ""} disponible{options > 1 ? "s" : ""}</div></div>
                      {selected ? <Badge variant="secondary" className="mr-2 text-[10px]">{selected}</Badge> : null}
                      <span className="text-muted-foreground">›</span>
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
