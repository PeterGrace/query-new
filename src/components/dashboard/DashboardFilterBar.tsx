'use client';

import { useCallback } from 'react';
import { DashboardFilterDefinition } from '@/types';
import { ChevronDown, Filter, Loader2 } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

interface DashboardFilterBarProps {
  filters: DashboardFilterDefinition[];
  values: Record<string, unknown>;
  onChange: (values: Record<string, unknown>) => void;
  loading: boolean;
  /** Controls re-run the charts' SQL; off when the viewer can't refresh. */
  disabled?: boolean;
}

export function DashboardFilterBar({ filters, values, onChange, loading, disabled = false }: DashboardFilterBarProps) {
  const handleChange = useCallback(
    (paramName: string, value: unknown) => {
      if (disabled) return;
      onChange({ ...values, [paramName]: value });
    },
    [values, onChange, disabled],
  );

  if (filters.length === 0) return null;

  return (
    // Wraps: three filter controls run past 500px, and `px-6` was also out of
    // step with the `px-4` used by the header and time-range rows.
    <div className="flex flex-wrap items-center gap-2 md:gap-3 px-3 sm:px-4 md:px-6 py-2 border-b bg-muted/30">
      <div className="flex items-center gap-1.5 text-muted-foreground">
        <Filter className="h-3.5 w-3.5" />
        <span className="text-xs font-medium">Filters</span>
      </div>

      {filters.map((filter) => (
        <FilterControl
          key={filter.id}
          filter={filter}
          value={values[filter.param_name]}
          disabled={disabled}
          onChange={(val) => handleChange(filter.param_name, val)}
        />
      ))}

      {loading && (
        <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground ml-auto" />
      )}
    </div>
  );
}

interface FilterControlProps {
  filter: DashboardFilterDefinition;
  value: unknown;
  onChange: (value: unknown) => void;
  disabled: boolean;
}

function FilterControl({ filter, value, onChange, disabled }: FilterControlProps) {
  switch (filter.type) {
    case 'select':
      return (
        <div className="flex items-center gap-1.5">
          <label className="text-xs text-muted-foreground whitespace-nowrap">
            {filter.label}
          </label>
          <select
            className="rounded-md border bg-background px-2 py-1 text-xs disabled:opacity-50"
            disabled={disabled}
            value={(value as string) ?? filter.default_value}
            onChange={(e) => onChange(e.target.value)}
          >
            {filter.possible_values?.map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
        </div>
      );

    case 'multi_select': {
      const selected = Array.isArray(value) ? (value as string[]) : [];
      const options = filter.possible_values ?? [];
      const allSelected = options.length > 0 && selected.length === options.length;
      const triggerLabel =
        selected.length === 0 || allSelected
          ? 'All'
          : selected.length === 1
            ? selected[0]
            : `${selected.length} selected`;

      return (
        <div className="flex items-center gap-1.5">
          <label className="text-xs text-muted-foreground whitespace-nowrap">
            {filter.label}
          </label>
          <DropdownMenu>
            <DropdownMenuTrigger disabled={disabled} className="disabled:opacity-50 inline-flex items-center justify-between gap-1.5 rounded-md border bg-background px-2 py-1 text-xs min-w-[120px] hover:bg-accent">
              <span className="truncate max-w-[160px]">{triggerLabel}</span>
              <ChevronDown className="h-3 w-3 opacity-50 shrink-0" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="max-h-72 min-w-[180px]">
              {options.length === 0 ? (
                <div className="px-2 py-1.5 text-xs text-muted-foreground">
                  No options
                </div>
              ) : (
                <>
                  <div className="flex items-center gap-1 px-1 py-1">
                    <button
                      type="button"
                      className="flex-1 rounded-sm px-2 py-1 text-xs text-left hover:bg-accent"
                      onClick={() => onChange(options)}
                    >
                      Select all
                    </button>
                    <button
                      type="button"
                      className="flex-1 rounded-sm px-2 py-1 text-xs text-left hover:bg-accent"
                      onClick={() => onChange([])}
                    >
                      Clear
                    </button>
                  </div>
                  <DropdownMenuSeparator />
                </>
              )}
              {options.map((opt) => {
                const isChecked = selected.includes(opt);
                return (
                  <DropdownMenuCheckboxItem
                    key={opt}
                    checked={isChecked}
                    onCheckedChange={(checked) => {
                      const next = checked
                        ? [...selected, opt]
                        : selected.filter((v) => v !== opt);
                      onChange(next);
                    }}
                    onSelect={(e) => e.preventDefault()}
                  >
                    {opt}
                  </DropdownMenuCheckboxItem>
                );
              })}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      );
    }

    case 'date_range': {
      // date_range filters use two params: the param_name itself is used
      // for the start date, with convention param_name = "start_date"
      // and a paired "end_date" handled as a separate filter definition.
      // For a single date_range control, we treat the value as a single date string.
      return (
        <div className="flex items-center gap-1.5">
          <label className="text-xs text-muted-foreground whitespace-nowrap">
            {filter.label}
          </label>
          <input
            type="date"
            className="rounded-md border bg-background px-2 py-1 text-xs disabled:opacity-50"
            disabled={disabled}
            value={(value as string) ?? ''}
            onChange={(e) => onChange(e.target.value || filter.default_value)}
          />
        </div>
      );
    }

    default:
      return null;
  }
}
