import { cn } from "@/lib/utils";

/**
 * 致用户的一封信。
 * 同时用于「帮助中心」开篇与老板首次登录弹窗，文案集中在此处维护。
 */
export function LetterContent({ className }: { className?: string }) {
  return (
    <article
      className={cn(
        "space-y-5 text-body leading-7 text-foreground/90",
        className
      )}
    >
      <p className="text-body font-medium text-foreground">你好，店主：</p>

      <p>
        写下这段话时，我想到的不是功能列表，而是店里那些具体的时刻：前台排着队，
        手机里记着谁的疫苗快到期，笼位表画在纸上，一天的账要等到打烊才对得上。
        宠纪 PetEra 是为这些时刻做的。
      </p>

      <p>
        做这套系统的初衷很简单：让每天都要做的事少一点慌乱。收银、会员、预约、寄养、库存，
        本来就是一回事——都是同一只宠物、同一个客人、同一天的经营。把它们放在一起，
        信息不用再靠记忆和聊天记录来回搬。所以它不追求功能多，而追求你忙起来的时候，
        仍然找得到、点得对、算得清。
      </p>

      <p>
        有件事想坦白说：这套系统是免费的，也不打算做付费墙。未来如果有更新，
        已经能用的功能不会因为没付费而收回。它能不能继续变好，取决于它是否真的帮到了你。
      </p>

      <div className="rounded-xl bg-primary-soft/70 px-4 py-3 text-[14px] leading-6 text-foreground">
        如果有一天，它确实帮你省下了时间、理清了账，或者让你少漏掉一个该回访的客人，
        而你也愿意表达一点心意，可以在右上角找到「支持宠纪」。金额随心，
        不赞助也完全不影响任何功能与更新。这不是交易，更像你路过一家小店，
        觉得它做得还不错，于是说了一声「加油」。
      </div>

      <p>
        手册后面写的是具体怎么用。有看不懂的地方，先照着做一遍；做顺了，再按自己的习惯调整。
        系统是工具，店才是你的。
      </p>

      <p>愿你和小店，还有每一只来的毛孩子，都被好好对待。</p>

      <p className="font-medium text-primary">宠爱有纪，经营有据。</p>

      <p className="pt-2 text-right text-caption text-muted-foreground">
        —— 宠纪 PetEra 开发者
      </p>
    </article>
  );
}
