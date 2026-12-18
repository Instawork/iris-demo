"use client"

import { Check, FileText, Loader2, Upload, X } from "lucide-react"
import { useEffect, useEffectEvent, useRef, useState } from "react"

import type { SampleRenewal } from "@/hooks/use-tour"
import { CERT_TITLE, certificateFile, showSampleRenewal, type CertificateProgress } from "@/lib/certificate"
import { formatDateFull, todayISO } from "@/lib/dates"
import { compassDemo } from "@/lib/demo-mode"
import { useStore } from "@/lib/store"
import type { Pro, RequirementId } from "@/lib/types"
import { cn } from "@/lib/utils"
import { readDocument } from "@/lib/verification"

type Phase = "pick" | CertificateProgress | "done" | "held" | "failed"

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function verificationProgress(phase: Phase, reason?: string) {
  if (compassDemo) {
    if (phase === "verifying") return "Checking the number format and dates"
    if (phase === "held") return `${reason ?? "Verification pending"}. Waiting for Compass compliance review.`
    return "Verification recorded"
  }
  if (phase === "verifying") return "Checking it with the issuer"
  if (phase === "held") return `Waiting on Compass compliance: ${reason ?? "the issuer had no match"}`
  return "Verified with the issuer"
}

export function CertUpload({ pro, requirement, onClose, sample }: { pro: Pro; requirement: RequirementId; onClose: () => void; sample?: SampleRenewal }) {
  const verifyRequirement = useStore((s) => s.verifyRequirement)
  const input = useRef<HTMLInputElement>(null)
  const [phase, setPhase] = useState<Phase>("pick")
  const [file, setFile] = useState<File>()
  const [preview, setPreview] = useState<string>()
  const [reason, setReason] = useState<string>()
  const [over, setOver] = useState(false)
  const found = readDocument(requirement, pro.id, todayISO())

  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview])

  const take = async (next?: File, signal?: AbortSignal) => {
    if (!next || phase !== "pick" || (sample && !signal)) return
    setFile(next)
    if (next.type.startsWith("image/")) setPreview(URL.createObjectURL(next))
    const verify = async () => {
      const saved = pro.compliance[requirement]?.verification
      if (sample?.replay || (sample && saved?.result === "verified")) return saved
      return verifyRequirement(pro.id, requirement, { ...found, file: next.name })
    }
    const checkFile = async () => {
      setPhase("reading")
      await wait(1000)
      setPhase("verifying")
      const [answer] = await Promise.all([verify(), wait(1100)])
      return answer
    }
    const answer = signal ? await showSampleRenewal(signal, setPhase, verify) : await checkFile()
    if (signal?.aborted) return
    if (!answer) return setPhase(sample ? "failed" : "pick")
    if (answer.result !== "verified") {
      setReason(answer.reason)
      return setPhase("held")
    }
    setPhase("done")
    if (sample) return
    await wait(1400)
    onClose()
  }

  const startSample = useEffectEvent((signal: AbortSignal) => {
    void take(certificateFile(pro, requirement, todayISO()), signal)
  })
  useEffect(() => {
    if (!sample) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => startSample(controller.signal), 650)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [sample])

  const read = phase === "verifying" || phase === "done" || phase === "held" || phase === "failed"
  const prefix = !sample ? "Upload " : sample.replay ? "Replay · " : ""
  return (
    <div className="ml-7 flex flex-col gap-3 rounded-lg border border-border bg-muted/40 p-3" data-tour="cert-upload" data-phase={phase} aria-live="polite">
      <div className="flex items-center justify-between gap-2">
        <span className="text-caption-1 font-semibold">
          {prefix}{pro.firstName}&apos;s {(CERT_TITLE[requirement] ?? "certificate").toLowerCase()}
          {compassDemo && !sample && " · Simulated verification"}
        </span>
        {phase === "pick" && !sample && (
          <button type="button" className="rounded p-0.5 text-faded hover:text-foreground" onClick={onClose} aria-label="Cancel upload">
            <X className="size-3.5" />
          </button>
        )}
      </div>
      {phase === "pick" ? (
        <button
          type="button"
          disabled={!!sample}
          onClick={() => input.current?.click()}
          onDragOver={(e) => {
            e.preventDefault()
            setOver(true)
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault()
            setOver(false)
            void take(e.dataTransfer.files[0])
          }}
          className={cn(
            "flex flex-col items-center gap-1.5 rounded-lg border border-dashed border-border bg-background px-4 py-5 text-center transition-colors hover:border-foreground/30",
            over && "border-foreground/40 bg-muted",
          )}
          data-tour="cert-dropzone"
        >
          <Upload className="size-5 text-faded" />
          {sample ? (
            <span className="text-body-3 font-medium">Preparing upload</span>
          ) : (
            <>
              <span className="text-body-3 font-medium">Drop a photo or PDF of the card</span>
              <span className="text-caption-1 text-faded">Or click to choose a file</span>
            </>
          )}
        </button>
      ) : (
        <div className={cn("flex gap-3", sample && "flex-col sm:flex-row")}>
          <div className={cn("flex shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-background", sample ? "aspect-[640/420] w-full sm:w-44" : "h-24 w-36")}>
            {preview ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={preview} alt={file?.name ?? "Uploaded certificate"} className="size-full object-contain" />
            ) : (
              <FileText className="size-6 text-faded" />
            )}
          </div>
          <ol className="flex min-w-0 flex-1 flex-col gap-1.5 text-caption-1">
            <Line state={phase === "uploading" ? "busy" : "done"}>{phase === "uploading" ? "Uploading" : "Uploaded"} {file?.name}</Line>
            {phase !== "uploading" && (
              <Line state={phase === "reading" ? "busy" : "done"}>
                {read ? (
                  <>
                    {compassDemo ? "Certificate" : "Iris read it: certificate"} {found.reference}
                    {found.expiresOn ? `, ${compassDemo ? "expires" : "valid to"} ${formatDateFull(found.expiresOn)}` : ""}
                  </>
                ) : compassDemo ? (
                  "Reading card details"
                ) : (
                  "Iris is reading the card"
                )}
              </Line>
            )}
            {read && phase !== "failed" && (
              <Line state={phase === "verifying" ? "busy" : phase === "held" ? "held" : "done"}>
                {verificationProgress(phase, reason)}
              </Line>
            )}
          </ol>
        </div>
      )}
      <input
        ref={input}
        type="file"
        accept="image/*,.pdf"
        className="hidden"
        data-cert-file={requirement}
        onChange={(e) => {
          void take(e.target.files?.[0])
          e.target.value = ""
        }}
      />
      {phase === "failed" && <p className="text-caption-1 text-critical-fg">The check didn’t save. Close and try again.</p>}
      {(phase === "held" || phase === "failed") && (
        <button type="button" className="self-end text-caption-1 font-medium text-faded hover:text-foreground" onClick={onClose}>
          Close
        </button>
      )}
    </div>
  )
}

function Line({ state, children }: { state: "busy" | "done" | "held"; children: React.ReactNode }) {
  return (
    <li className={cn("flex items-start gap-1.5", state === "held" && "text-warning-fg")}>
      {state === "busy" ? (
        <Loader2 className="mt-0.5 size-3 shrink-0 animate-spin text-faded" />
      ) : state === "done" ? (
        <Check className="mt-0.5 size-3 shrink-0 text-positive-fg" />
      ) : (
        <X className="mt-0.5 size-3 shrink-0" />
      )}
      <span className="min-w-0 break-words">{children}</span>
    </li>
  )
}
