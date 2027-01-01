"use client"

// 桌面端不支持 window.prompt，统一用该弹窗收集单行文本（如新建分类名称）。
import { useState } from "react"

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

export type PromptDialogResult = { ok: boolean; error?: string }

type PromptDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: string
  label?: string
  placeholder?: string
  submitLabel?: string
  /** 提交进行中的按钮文案（长耗时操作可覆盖，默认「创建中…」） */
  pendingLabel?: string
  maxLength?: number
  /** 是否必填，false 时允许提交空值（用于备注等选填字段） */
  required?: boolean
  onSubmit: (value: string) => Promise<PromptDialogResult>
}

function PromptDialog({ open, onOpenChange, ...formProps }: PromptDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="confirm">
        {/* 关闭即卸载，重新打开时自然重置输入与错误，无需在 effect 中同步 state */}
        {open && <PromptForm {...formProps} onOpenChange={onOpenChange} />}
      </DialogContent>
    </Dialog>
  )
}

function PromptForm({
  onOpenChange,
  title,
  description,
  label = "名称",
  placeholder,
  submitLabel = "创建",
  pendingLabel = "创建中…",
  maxLength = 20,
  required = true,
  onSubmit,
}: Omit<PromptDialogProps, "open">) {
  const [value, setValue] = useState("")
  const [pending, setPending] = useState(false)
  const [error, setError] = useState("")

  const submit = async () => {
    const v = value.trim()
    if (required && !v) {
      setError(`请输入${label}`)
      return
    }
    setPending(true)
    try {
      const r = await onSubmit(v)
      if (r.ok) {
        onOpenChange(false)
      } else {
        setError(r.error ?? "操作失败")
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "操作失败")
    } finally {
      setPending(false)
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle hint={description}>{title}</DialogTitle>
      </DialogHeader>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <div>
          <Label>{label}</Label>
          <Input
            autoFocus
            value={value}
            maxLength={maxLength}
            placeholder={placeholder}
            onChange={(e) => {
              setValue(e.target.value)
              if (error) setError("")
            }}
          />
          {error && <p className="mt-1.5 text-caption text-destructive">{error}</p>}
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={() => onOpenChange(false)} disabled={pending}>
            取消
          </Button>
          <Button type="submit" disabled={pending} loading={pending} loadingLabel={pendingLabel}>
            {submitLabel}
          </Button>
        </div>
      </form>
    </>
  )
}

export { PromptDialog }
