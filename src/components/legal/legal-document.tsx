import type { ReactNode } from "react";

// 协议正文唯一实现：独立路由页（/legal/*）与认证页内浮层共用，避免两处正文漂移。
export type LegalDocKey = "terms" | "privacy";

type LegalSection = {
  heading: string;
  paragraphs?: string[];
  bullets?: string[];
};

type LegalDoc = {
  title: string;
  version: string;
  /** 标题下方的适用范围补充说明（如个人信息处理告知） */
  scopeNote?: string;
  sections: LegalSection[];
};

export const LEGAL_DOCS: Record<LegalDocKey, LegalDoc> = {
  terms: {
    title: "服务协议",
    version: "版本：2027-01-01",
    sections: [
      {
        heading: "一、服务说明",
        paragraphs: [
          "宠纪 PetEra 提供宠物店经营管理软件：一个客户端支持云端模式（浏览器/桌面端，数据云端存储，需联网）与本机模式（桌面端，数据仅存本机，首次联网校验后可断网使用）。两种模式不做运行时切换与双向同步。",
        ],
      },
      {
        heading: "二、账号与门店",
        bullets: [
          "账号以手机号唯一标识自然人；注册时同一手机号仅可注册一次，首次注册同时创建默认门店并成为该店老板。",
          "门店可由多名老板共管；门店必须至少保留一名老板。移除成员立即生效并记入审计日志。",
          "请妥善保管账号密码与短信验证码；因保管不善造成的损失由账号持有人承担。",
        ],
      },
      {
        heading: "三、使用规范",
        paragraphs: [
          "不得利用本软件从事违法活动、录入虚假交易或侵害他人合法权益；不得尝试绕过租户隔离、越权访问其他门店数据。",
        ],
      },
      {
        heading: "四、数据与责任",
        bullets: [
          "云端模式数据由服务方按租户隔离存储并执行日终对账与资损告警；本机模式数据仅存于本机，请自行做好备份。",
          "因网络中断导致的云端写操作不可用，系统会明确提示并禁用写入口；已缓存只读数据仅供参考。",
          "因不可抗力、云服务中断等导致的服务不可用，按法律与托管服务协议约定处理。",
        ],
      },
      {
        heading: "五、变更与终止",
        paragraphs: [
          "协议更新将在应用内公示；您可随时导出数据、删除门店数据或注销账号。注销后账号登录凭据与成员关系将被清除。",
        ],
      },
    ],
  },
  privacy: {
    title: "个人信息处理告知",
    version: "版本：2027-01-01",
    scopeNote: " · 适用于宠纪 PetEra 云端模式与本机模式",
    sections: [
      {
        heading: "一、我们收集哪些信息",
        bullets: [
          "账号信息：手机号、姓名、登录密码（加密存储）；修改绑定手机号/重置密码时使用短信验证码。",
          "门店经营信息：会员姓名/手机号/宠物档案、订单与支付记录、储值余额与流水、库存与批次、预约与寄养记录、员工档案与提成数据。",
          "设备与安全信息：登录会话标识、操作审计日志（成员变更、门店切换、权限拒绝、数据导出与删除）。",
        ],
      },
      {
        heading: "二、我们如何使用",
        paragraphs: [
          "上述信息仅用于提供宠物店经营管理功能、身份校验、资金对账与安全审计；不用于营销推送，不向第三方出售或共享，法律另有规定除外。",
        ],
      },
      {
        heading: "三、存储与保护",
        bullets: [
          "云端模式：数据按门店（租户）隔离存储于中国境内云数据库，传输使用 HTTPS，密码以 bcrypt 哈希存储。",
          "本机模式：数据仅保存在本机数据目录，不自动同步到云端；离线凭据经操作系统安全存储（Windows DPAPI / macOS Keychain）加密保存，不写入浏览器明文存储。",
          "门店之间数据严格隔离，跨门店访问会被服务端拒绝并记录审计日志。",
        ],
      },
      {
        heading: "四、您的权利",
        bullets: [
          "查询与更正：登录后在门店设置中修改门店与账号资料。",
          "导出：在「门店设置 → 门店信息 → 数据与隐私」导出账号资料或本店业务数据（JSON）。",
          "删除：可删除本店全部业务数据，或注销账号（仍为门店唯一老板时需先邀请其他老板或删除门店数据）；删除操作不可恢复。",
          "撤回同意：注销账号即撤回个人信息处理同意；撤回不影响撤回前已进行的处理。",
        ],
      },
      {
        heading: "五、多老板共管告知",
        paragraphs: [
          "同一门店可有多名老板共同管理会员与经营数据。邀请人创建邀请、被邀请人接受邀请均会记录审计日志；邀请页会说明授权范围。",
        ],
      },
      {
        heading: "六、留存与联系",
        paragraphs: [
          "经营数据在门店存续期间保留；删除门店数据或注销账号后按法律规定及备份策略处理。如有疑问，请联系门店经营者或产品运营方。",
        ],
      },
    ],
  },
};

/**
 * 协议正文（版本行 + 章节），不含页面/弹层外壳。
 * headingAs 控制章节标题层级：独立页用 h2，浮层内页面已有 DialogTitle 仍用 h2 保持一致。
 */
export function LegalDocumentBody({ doc }: { doc: LegalDocKey }): ReactNode {
  const meta = LEGAL_DOCS[doc];
  return (
    <div className="text-body leading-relaxed">
      <p className="mt-2 text-caption text-muted-foreground">
        {meta.version}
        {meta.scopeNote ?? ""}
      </p>
      {meta.sections.map((section) => (
        <section key={section.heading} className="mt-6 space-y-2">
          <h2 className="text-body font-semibold text-foreground">{section.heading}</h2>
          {section.paragraphs?.map((p) => (
            <p key={p} className="text-muted-foreground">
              {p}
            </p>
          ))}
          {section.bullets && (
            <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
              {section.bullets.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}
