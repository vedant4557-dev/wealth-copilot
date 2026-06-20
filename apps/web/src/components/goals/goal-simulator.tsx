"use client";

import { useState } from "react";
import { api }      from "@/lib/api";
import { formatINR, formatMonths } from "@/lib/format";
import type { MonteCarloResult }   from "@/types";

export function GoalSimulator() {
  const [corpus,   setCorpus]   = useState(500000);
  const [sip,      setSip]      = useState(10000);
  const [target,   setTarget]   = useState(5000000);
  const [years,    setYears]    = useState(20);
  const [returns,  setReturns]  = useState(12);
  const [result,   setResult]   = useState<MonteCarloResult | null>(null);
  const [loading,  setLoading]  = useState(false);

  async function simulate() {
    setLoading(true);
    try {
      const targetDate = new Date();
      targetDate.setFullYear(targetDate.getFullYear() + years);

      const res = await api.post<MonteCarloResult>("/api/goals/simulate", {
        currentCorpus:  corpus,
        monthlyContrib: sip,
        targetCorpus:   target,
        targetDate:     targetDate.toISOString(),
        expectedReturn: returns / 100,
      });
      setResult(res);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }

  const probColor =
    !result        ? "text-muted-foreground" :
    result.probability >= 80 ? "text-success" :
    result.probability >= 50 ? "text-warning" :
    "text-destructive";

  return (
    <div className="card space-y-4">
      <div>
        <h2 className="text-sm font-medium">Goal Simulator</h2>
        <p className="text-[11px] text-muted-foreground">
          10,000 Monte Carlo scenarios
        </p>
      </div>

      {/* Inputs */}
      <div className="space-y-3">
        <SimInput
          label="Current corpus"
          value={corpus}
          onChange={setCorpus}
          prefix="₹"
          step={50000}
        />
        <SimInput
          label="Monthly SIP"
          value={sip}
          onChange={setSip}
          prefix="₹"
          step={1000}
        />
        <SimInput
          label="Target corpus"
          value={target}
          onChange={setTarget}
          prefix="₹"
          step={500000}
        />
        <SimInput
          label="Time horizon"
          value={years}
          onChange={setYears}
          suffix="years"
          step={1}
          min={1}
          max={40}
        />
        <SimInput
          label="Expected return"
          value={returns}
          onChange={setReturns}
          suffix="% p.a."
          step={0.5}
          min={5}
          max={25}
        />
      </div>

      <button
        onClick={simulate}
        disabled={loading}
        className="w-full rounded-md bg-gold/90 py-2 text-sm font-medium text-background hover:bg-gold disabled:opacity-50"
      >
        {loading ? "Running 10K simulations..." : "Simulate"}
      </button>

      {/* Result */}
      {result && (
        <div className="space-y-3 border-t border-border pt-3">
          <div className="flex items-center justify-between">
            <span className="text-[12px] text-muted-foreground">Success probability</span>
            <span className={`text-2xl font-mono font-medium ${probColor}`}>
              {result.probability}%
            </span>
          </div>

          {/* Probability bar */}
          <div className="h-2 rounded-full bg-border">
            <div
              className={`h-full rounded-full transition-all ${
                result.probability >= 80 ? "bg-success" :
                result.probability >= 50 ? "bg-warning" : "bg-destructive"
              }`}
              style={{ width: `${result.probability}%` }}
            />
          </div>

          <div className="grid grid-cols-2 gap-2 text-[12px]">
            <div>
              <p className="text-muted-foreground">Pessimistic (p10)</p>
              <p className="font-mono font-medium">{formatINR(result.p10Corpus)}</p>
            </div>
            <div>
              <p className="text-muted-foreground">Median (p50)</p>
              <p className="font-mono font-medium">{formatINR(result.medianCorpus)}</p>
            </div>
            <div>
              <p className="text-muted-foreground">Optimistic (p90)</p>
              <p className="font-mono font-medium">{formatINR(result.p90Corpus)}</p>
            </div>
            <div>
              <p className="text-muted-foreground">Required SIP (90%)</p>
              <p className="font-mono font-medium text-gold-foreground">
                {formatINR(result.requiredSip)}/mo
              </p>
            </div>
          </div>

          {result.shortfall < 0 && (
            <p className="text-[11px] text-warning">
              Median outcome is {formatINR(Math.abs(result.shortfall))} short of target.
              Increase SIP to {formatINR(result.requiredSip)}/month for 90% confidence.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function SimInput({
  label, value, onChange, prefix, suffix, step, min, max,
}: {
  label:    string;
  value:    number;
  onChange: (v: number) => void;
  prefix?:  string;
  suffix?:  string;
  step?:    number;
  min?:     number;
  max?:     number;
}) {
  return (
    <div>
      <label className="label mb-1 block">{label}</label>
      <div className="flex items-center gap-1 rounded-md border border-border bg-background-subtle px-2 py-1.5">
        {prefix && <span className="text-[12px] text-muted-foreground">{prefix}</span>}
        <input
          type="number"
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          step={step}
          min={min}
          max={max}
          className="flex-1 bg-transparent text-[13px] font-mono outline-none"
        />
        {suffix && <span className="text-[12px] text-muted-foreground">{suffix}</span>}
      </div>
    </div>
  );
}
