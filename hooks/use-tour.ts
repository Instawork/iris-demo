"use client"

import { create } from "zustand"
import { createJSONStorage, persist } from "zustand/middleware"

import { compassDemo } from "@/lib/demo-mode"
import type { RequirementId } from "@/lib/types"

/** The counters and time when the tour began. Anything numbered at or above them, or done after it, is the player's own work. */
export interface TourBase {
  sg: number
  inv: number
  rep: number
  at: string
}

/** What the player picked, so later steps follow their choice. */
export interface TourPicks {
  proId?: string
  invoiceId?: string
  groupId?: string
  docId?: RequirementId
  sheetId?: string
}

/** A presenter-requested upload belongs to one visit only. Never restore it from storage. */
export interface SampleRenewal {
  visit: string
  proId: string
  replay: boolean
}

/** Where the guided tour stands. Kept for the tab's session, so a reload picks up the same step. */
interface TourState extends TourPicks {
  active: boolean
  index: number
  enteredAt: string
  renewal?: SampleRenewal
  base: TourBase
  /** The base as the demo reset left it, so a step played any time in this run counts as done. */
  start: TourBase
  done: string[]
  skipped: string[]
  /** Steps whose start the server has a checkpoint of this run, besides the reset itself. */
  saved: string[]
  open: () => void
  /** Starts the demo at `index`, or at the first part. */
  begin: (base: TourBase, index?: number) => void
  rebase: (base: TourBase) => void
  /** Rebases at the start of a run. */
  restart: (base: TourBase) => void
  go: (index: number) => void
  finish: (id: string, how: "done" | "skipped") => void
  remember: (patch: TourPicks) => void
  kept: (id: string) => void
  exit: () => void
}

const now = () => new Date().toISOString()

export const useTour = create<TourState>()(
  persist(
    (set) => ({
      active: false,
      index: 0,
      enteredAt: "",
      base: { sg: 0, inv: 0, rep: 0, at: "" },
      start: { sg: 0, inv: 0, rep: 0, at: "" },
      done: [],
      skipped: [],
      saved: [],
      open: () => set({ active: true, index: 0, enteredAt: now(), done: [], skipped: [], proId: undefined, invoiceId: undefined, groupId: undefined, docId: undefined, sheetId: undefined }),
      begin: (base, index) => set((s) => ({ base, index: index ?? s.index + 1, enteredAt: now() })),
      rebase: (base) => set({ base }),
      restart: (base) => set({ base, start: base, saved: [] }),
      go: (index) => set({ index, enteredAt: now(), renewal: undefined }),
      finish: (id, how) =>
        set((s) => ({
          index: s.index + 1,
          enteredAt: now(),
          renewal: undefined,
          done: how === "done" ? [...s.done.filter((x) => x !== id), id] : s.done,
          skipped: how === "skipped" ? [...s.skipped.filter((x) => x !== id), id] : s.skipped,
        })),
      remember: (patch) => set(patch),
      kept: (id) => set((s) => (s.saved.includes(id) ? s : { saved: [...s.saved, id] })),
      exit: () => set({ active: false, renewal: undefined }),
    }),
    {
      name: compassDemo ? "iris-compass-tour-v4" : "iris-tour-v3",
      storage: createJSONStorage(() => sessionStorage),
      skipHydration: true,
      partialize: ({ active, index, enteredAt, base, start, done, skipped, saved, proId, invoiceId, groupId, docId, sheetId }) => ({ active, index, enteredAt, base, start, done, skipped, saved, proId, invoiceId, groupId, docId, sheetId }),
    },
  ),
)
