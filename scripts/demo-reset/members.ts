// 会员与宠物生成 + 储值充值计划（充值事件由时间线模拟消费）
import { addDays, addMonths, chance, gauss, pick, pickW, randInt, genId } from "./common";
import { add, members, type MemberState, type PetRow } from "./state";

const SURNAMES = "王李张刘陈杨黄赵周吴徐孙马朱胡郭何高林罗郑梁谢宋唐许韩冯邓曹彭曾肖田董袁潘于蒋蔡余杜叶程苏魏吕丁任沈姚卢".split("");
const GIVEN = [
  "芳","娜","敏","静","丽","娟","艳","玲","萍","雪","慧","婷","玉","燕","倩","琳",
  "伟","强","磊","军","洋","勇","杰","涛","明","超","辉","健","俊","峰","斌","博",
  "梓涵","雨桐","子轩","浩然","欣怡","宇轩","思远","梦琪","可馨","志远","一诺","若曦",
];
const PET_NAMES = ["豆豆","旺财","咪咪","球球","布丁","雪球","花花","黑仔","麦兜","乐乐","糯米","汤圆","哈瑞","肥肥","毛毛","小白","果冻","椰奶","丸子","核桃","芝麻","元宝","可乐","橙子","奶糖","小煤球","皮蛋","阿福","念念","多乐","辛巴","妮妮","跳跳","当当","米修","老虎","年糕","麻薯","曲奇","舒克"];
const DOG_BREEDS: Array<[string, number, number]> = [
  // [品种, 体重min, 体重max]
  ["泰迪", 3, 7], ["柯基", 9, 14], ["比熊", 4, 7], ["博美", 2, 4], ["柴犬", 8, 12],
  ["边牧", 14, 22], ["金毛", 25, 34], ["拉布拉多", 25, 36], ["萨摩耶", 18, 30],
  ["雪纳瑞", 5, 9], ["中华田园犬", 10, 25], ["西高地", 7, 10], ["比格", 9, 14],
];
const CAT_BREEDS: Array<[string, number, number]> = [
  ["英短", 3.5, 6.5], ["美短", 3.5, 6], ["布偶", 4, 8], ["暹罗", 2.5, 5],
  ["橘猫", 3.5, 7.5], ["狸花猫", 3, 6], ["加菲", 3.5, 7], ["缅因", 6, 10],
];
const ALLERGIES = ["对鸡肉过敏", "对牛肉过敏", "皮肤敏感，用低敏香波", "对谷物过敏", "花粉过敏（春季注意）"];
const NOTES = ["胆小，洗澡需要安抚", "性格活泼爱扑人", "挑食，只吃冻干拌粮", "怕吹风机，建议自然风干", "社会化良好", "初次到店，注意应激"];

// 充值档位：[本金元, 赠送元, 权重]
const RECHARGE_TIERS: Array<[number, number, number]> = [
  [300, 0, 14], [500, 30, 20], [800, 50, 8], [1000, 80, 18], [1500, 100, 8],
  [2000, 200, 14], [3000, 350, 6], [5000, 600, 3], [8000, 1000, 1],
];

export type RechargeEvent = { date: Date; principal: number; gift: number };
export const rechargePlan = new Map<string, RechargeEvent[]>();

const usedPhones = new Set<string>();
function genPhone(): string {
  for (;;) {
    const p = pick(["139", "138", "137", "158", "186", "177", "150"]) + String(randInt(10000000, 99999999));
    if (!usedPhones.has(p)) {
      usedPhones.add(p);
      return p;
    }
  }
}

export function buildMembers(now: Date, start: Date) {
  const TARGET = 220;
  // 每月新增会员数：2025 年 6~9 人/月，2026 年 10~14 人/月
  let created = 0;
  const nameUsed = new Set<string>();
  for (let cursor = new Date(start); cursor <= now && created < TARGET; cursor = addMonths(cursor, 1)) {
    const monthIdx = (cursor.getFullYear() - start.getFullYear()) * 12 + cursor.getMonth();
    const joins = monthIdx < 12 ? randInt(6, 9) : randInt(10, 14);
    for (let i = 0; i < joins && created < TARGET; i++) {
      const joinedAt = addDays(cursor, randInt(0, 27));
      if (joinedAt > now) continue;
      created++;
      const name = makeName(nameUsed);
      const isFemale = chance(0.62);
      const m: MemberState = {
        id: genId("mem"),
        name,
        phone: genPhone(),
        joinedAt,
        principal: 0,
        gift: 0,
        level: "NORMAL",
        memberExpiresAt: null,
        lastRechargeAt: null,
        accumulatedDiscountCents: 0,
        pets: [],
        coupons: [],
      };
      // 充值计划：约 65% 的会员至少充值一次
      if (chance(0.65)) {
        const events: RechargeEvent[] = [];
        const times = pickW([1, 2, 3, 4], [46, 26, 18, 10]);
        let d = addDays(joinedAt, randInt(0, 25));
        for (let t = 0; t < times; t++) {
          if (d > now) break;
          const [principal, gift] = pickW(RECHARGE_TIERS.map((x) => [x[0], x[1]] as [number, number]), RECHARGE_TIERS.map((x) => x[2]));
          events.push({ date: d, principal: principal * 100, gift: gift * 100 });
          d = addMonths(d, randInt(6, 14));
          if (t === 0 && chance(0.3)) d = addMonths(d, 2); // 部分人短期内二次充值
        }
        rechargePlan.set(m.id, events);
      }
      members.push(m);
      add("member", {
        id: m.id,
        name,
        phone: m.phone,
        wechat: chance(0.5) ? `${name}_pet${randInt(10, 99)}` : null,
        birthday: chance(0.8) ? new Date(randInt(1965, 2006), randInt(0, 11), randInt(1, 28)) : null,
        gender: isFemale ? "FEMALE" : "MALE",
        remark: chance(0.15) ? pick(["老客户转介绍", "小区团购客户", "对价格敏感，多推套餐", "猫咪专属客户"]) : null,
        memberLevel: "NORMAL", // 模拟结束后按实际充值重评
        memberExpiresAt: null,
        lastRechargeAt: null,
        accumulatedDiscount: 0,
        balance: 0,
        giftBalance: 0,
        createdAt: joinedAt,
        updatedAt: joinedAt,
      });
      buildPets(m, joinedAt, now);
    }
  }
}

function makeName(used: Set<string>): string {
  for (;;) {
    const n = pick(SURNAMES) + (chance(0.55) ? pick(GIVEN) : pick(GIVEN) + pick(["琪","涵","轩","然","怡","馨"]));
    if (!used.has(n)) {
      used.add(n);
      return n;
    }
  }
}

function buildPets(m: MemberState, joinedAt: Date, now: Date) {
  const n = pickW([1, 2, 3], [64, 28, 8]);
  for (let i = 0; i < n; i++) {
    const isDog = chance(0.55);
    const breedPool = isDog ? DOG_BREEDS : CAT_BREEDS;
    const [breed, wMin, wMax] = pick(breedPool);
    // 到店时宠物年龄 0.2~12 岁
    const ageDays = randInt(70, 4380);
    const birthday = addDays(joinedAt, -ageDays);
    const pet: PetRow = {
      id: genId("pet"),
      memberId: m.id,
      name: PET_NAMES[randInt(0, PET_NAMES.length - 1)] + (i > 0 ? `${i + 1}` : ""),
      breed,
      isDog,
      weightKg: Math.round(gauss((wMin + wMax) / 2, (wMax - wMin) / 4, wMin * 0.8) * 10) / 10,
    };
    m.pets.push(pet);
    const neutered = ageDays > 240 ? chance(0.7) : chance(0.2);
    add("pet", {
      id: pet.id,
      memberId: m.id,
      name: pet.name,
      breed,
      gender: chance(0.5) ? "MALE" : "FEMALE",
      birthday,
      weight: pet.weightKg,
      isNeutered: neutered,
      allergies: chance(0.1) ? pick(ALLERGIES) : null,
      notes: chance(0.25) ? pick(NOTES) : null,
      createdAt: joinedAt,
      updatedAt: joinedAt,
    });
    buildHealthRecords(pet.id, birthday, joinedAt, now);
  }
}

function buildHealthRecords(petId: string, birthday: Date, joinedAt: Date, now: Date) {
  // 疫苗：1~3 条记录，狂犬 / 四联（猫：猫三联）
  const vNames = ["狂犬疫苗", "犬四联", "猫三联"];
  const vCount = randInt(1, 3);
  const usedV = new Set<string>();
  for (let i = 0; i < vCount; i++) {
    const name = pick(vNames.filter((v) => !usedV.has(v)) ?? [pick(vNames)]);
    if (!name || usedV.has(name)) continue;
    usedV.add(name);
    const vd = new Date(joinedAt.getTime() + randInt(0, Math.max(1, Math.floor((now.getTime() - joinedAt.getTime()) * 0.9))));
    if (vd > now) break;
    // 15% 的记录已过期未续（到期日早于今天）→ 触发疫苗提醒
    const overdue = chance(0.15);
    const nextDue = overdue ? addDays(now, -randInt(5, 90)) : addDays(vd, randInt(300, 400));
    add("petVaccine", {
      id: genId("vac"),
      petId,
      name,
      vaccineDate: vd,
      nextDueDate: nextDue,
      vetName: pick(["周锐", "陈医生", "李医生"]),
      notes: null,
    });
  }
  // 驱虫：1~4 条
  const dNames = ["大宠爱（体外）", "福来恩（体外）", "拜宠清（体内）", "海乐妙（体内）"];
  const dCount = randInt(1, 4);
  for (let i = 0; i < dCount; i++) {
    const dd = new Date(joinedAt.getTime() + randInt(0, Math.max(1, Math.floor((now.getTime() - joinedAt.getTime()) * 0.95))));
    if (dd > now) break;
    const overdue = chance(0.12);
    add("dewormRecord", {
      id: genId("dwg"),
      petId,
      name: pick(dNames),
      dewormDate: dd,
      nextDueDate: overdue ? addDays(now, -randInt(3, 60)) : addDays(dd, randInt(30, 95)),
      vetName: null,
      notes: null,
    });
  }
}
