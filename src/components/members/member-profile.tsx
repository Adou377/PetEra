"use client";

import { useCallback, useState } from "react";
import {
  Mail,
  Phone,
  MessageCircle,
  Calendar,
  StickyNote,
  CopyIcon,
  Pencil,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { MemberDetail } from "./member-detail-sheet";
import { LevelBadge } from "./level-badge";
import { MemberEditForm } from "./member-edit-form";

export function MemberProfile({ member }: { member: MemberDetail }) {
  const [editing, setEditing] = useState(false);

  const copyWechat = useCallback(async (wechat: string) => {
    try {
      await navigator.clipboard.writeText(wechat);
      toast.success("微信号已复制");
    } catch {
      toast.error("复制失败，请手动复制微信号");
    }
  }, []);

  const wechat = member.wechat;

  const rows = [
    { icon: Phone, label: "手机号", value: member.phone },
    { icon: MessageCircle, label: "微信", value: member.wechat ?? "—" },
    {
      icon: Calendar,
      label: "生日",
      value: member.birthday
        ? new Date(member.birthday).toLocaleDateString("zh-CN")
        : "—",
    },
    {
      icon: Mail,
      label: "性别",
      value: member.gender === "MALE" ? "男" : member.gender === "FEMALE" ? "女" : "—",
    },
    { icon: StickyNote, label: "备注", value: member.remark ?? "—" },
  ];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <LevelBadge
            level={member.memberLevel}
            label={member.level.label}
            family={member.levelFamily}
            craft={member.levelCraft}
            mix={member.levelMix}
            total={member.levelTotal}
            rank={member.levelRank}
            variant="full"
          />
          {member.memberExpiresAt && (
            <span className="text-caption text-muted-foreground">
              {new Date(member.memberExpiresAt).toLocaleDateString("zh-CN")} 到期
            </span>
          )}
        </div>
        {!editing && (
          <Button
            variant="outline"
            size="md"
            onClick={() => setEditing(true)}
            title="编辑会员档案"
          >
            <Pencil className="size-3.5" />
            编辑
          </Button>
        )}
      </div>

      {editing ? (
        <MemberEditForm member={member} onDone={() => setEditing(false)} />
      ) : (
        <>
          <div className="divide-y divide-border/50 rounded-xl border border-border/60 bg-card">
            {rows.map((row) => (
              <div
                key={row.label}
                className="flex items-center gap-3 px-4 py-3"
              >
                <row.icon className="h-4 w-4 text-muted-foreground" />
                <span className="w-16 text-caption text-muted-foreground">
                  {row.label}
                </span>
                <span className="min-w-0 flex-1 truncate text-body">{row.value}</span>
                {row.label === "微信" && wechat && (
                  <Button
                    variant="text"
                    size="md" iconOnly
                    onClick={() => void copyWechat(wechat)}
                    title="复制微信号"
                    aria-label="复制微信号"
                    className="text-muted-foreground hover:text-primary"
                  >
                    <CopyIcon className="size-3.5" />
                  </Button>
                )}
              </div>
            ))}
          </div>

          <div className="rounded-xl border border-border/60 bg-card px-4 py-3">
            <div className="text-caption text-muted-foreground">加入时间</div>
            <div className="mt-0.5 text-body">
              {new Date(member.createdAt).toLocaleDateString("zh-CN", {
                year: "numeric",
                month: "long",
                day: "numeric",
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
