import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import {
  axisLabel,
  axisStep,
  formatFvar,
  instanceMatches,
  isBinaryAxis,
  type FontAxis,
  type NamedInstance,
} from "@/lib/fonts/axes";
import { cn } from "@/lib/utils";

export function AxisSliders({
  axes,
  values,
  onChange,
  instances = [],
  italicTestId,
}: {
  axes: FontAxis[];
  values: Record<string, number>;
  onChange: (tag: string, value: number) => void;
  instances?: NamedInstance[];
  italicTestId?: string;
}) {
  if (!axes.length) return null;
  const dirty = axes.some((a) => Math.abs((values[a.tag] ?? a.def) - a.def) > 0.02);
  return (
    <div className="space-y-3">
      {instances.length || dirty ? (
        <div className="flex flex-wrap items-center gap-1">
          {instances.map((inst, i) => (
            <button
              key={`${inst.name}-${i}`}
              type="button"
              className={cn(
                "h-7 rounded-md px-2 text-xs",
                instanceMatches(inst, values) ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground",
              )}
              onClick={() => {
                for (const [tag, n] of Object.entries(inst.coords)) onChange(tag, n);
              }}
            >
              {inst.name}
            </button>
          ))}
          {dirty ? (
            <button
              type="button"
              className="ml-auto h-7 rounded-md border border-border px-2 text-xs text-muted-foreground hover:text-foreground"
              onClick={() => {
                for (const axis of axes) onChange(axis.tag, axis.def);
              }}
            >
              Reset axes
            </button>
          ) : null}
        </div>
      ) : null}
      {axes.map((axis) => {
        const raw = values[axis.tag] ?? axis.def;
        const value = Number.isFinite(raw) ? Math.min(axis.max, Math.max(axis.min, raw)) : axis.def;
        const span = axis.max - axis.min;
        if (!(span > 0) && !isBinaryAxis(axis)) return null;
        if (isBinaryAxis(axis)) {
          const on = value >= (axis.min + axis.max) / 2;
          return (
            <div key={axis.tag} className="flex h-8 items-center justify-between gap-2">
              <Label className="text-xs font-medium">
                {axisLabel(axis.tag, axis.name)}
                <span className="ml-1 font-mono text-[10px] uppercase text-muted-foreground">{axis.tag}</span>
              </Label>
              <Switch
                data-testid={axis.tag === "ital" ? italicTestId : undefined}
                checked={on}
                aria-label={axisLabel(axis.tag, axis.name)}
                onCheckedChange={(next) => onChange(axis.tag, next ? axis.max : axis.min)}
              />
            </div>
          );
        }
        const step = axisStep(axis);
        const suffix = axis.tag === "slnt" ? "°" : "";
        return (
          <div key={axis.tag} className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <Label className="text-xs font-medium">
                {axisLabel(axis.tag, axis.name)}
                <span className="ml-1 font-mono text-[10px] uppercase text-muted-foreground">{axis.tag}</span>
              </Label>
              <span className="font-mono text-xs tabular-nums text-muted-foreground">
                {formatFvar(value, step)}
                {suffix}
              </span>
            </div>
            <Slider
              min={axis.min}
              max={axis.max}
              step={step}
              value={[value]}
              aria-label={axisLabel(axis.tag, axis.name)}
              onValueChange={([n]) => onChange(axis.tag, n ?? axis.def)}
            />
          </div>
        );
      })}
    </div>
  );
}
