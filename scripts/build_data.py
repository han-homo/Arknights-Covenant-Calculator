"""Build the offline snapshot from cached, public Sequence I source tables."""
from argparse import ArgumentParser
from collections import Counter
from datetime import date
from pathlib import Path
from urllib.parse import quote
import hashlib
import json
import math
import re

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / ".cache" / "prts"
DATE = "2026-12-02"
BASE = "https://prts.wiki/w/"
EXCEL = "https://torappu.prts.wiki/gamedata/latest/excel/"
ENEMY_URL = "https://torappu.prts.wiki/gamedata/latest/levels/enemydata/enemy_database.json"
RECORD = BASE + "卫戍协议·规程/PRTS盟约记录"
SEASON = "act3autochess"
VERSION = "V3_1_1"
PATCH_VERSION = "1.0.1"
UPDATE_RECORD = BASE + "卫戍协议·规程/更新记录"
STATS = dict(atk="atk", maxHp="hp", **{"def": "def"}, magicResistance="res",
             baseAttackTime="interval", attackSpeed="aspd", spRecoveryPerSec="sp", blockCnt="block")
CLASSES = dict(PIONEER="先锋", WARRIOR="近卫", SNIPER="狙击", SUPPORT="辅助",
               CASTER="术师", SPECIAL="特种", MEDIC="医疗", TANK="重装")
WIKI_NAMES = {
    "char_608_acpion": "郁金香（卫戍协议）", "char_609_acguad": "Sharp（卫戍协议）",
    "char_610_acfend": "Mechanist（卫戍协议）", "char_611_acnipe": "Stormeye（卫戍协议）",
    "char_612_accast": "Pith（卫戍协议）", "char_613_acmedc": "Touch（卫戍协议）",
    "char_614_acsupo": "Raidian（卫戍协议）", "char_615_acspec": "Misery（卫戍协议）",
    "char_1037_amiya3": "阿米娅（医疗）",
}
HTML_TAG = re.compile(r"<(?:[@$][^>]+|/)>")
PLACEHOLDER = re.compile(r"\{(-?)([^{}:]+)(?::([^{}]*))?\}")


def load(name, *, required=True):
    path = CACHE / (name + ".json")
    if required or path.exists():
        return json.loads(path.read_bytes())
    return {}


def params(entries):
    return {row["key"]: row["valueStr"] if row.get("valueStr") is not None else row["value"]
            for row in entries or []}


def fmt(text, values=None):
    text = HTML_TAG.sub("", text or "").replace("\\n", "\n").strip()
    if values is None:
        return text
    keys = {key.lower(): value for key, value in values.items()}

    def replace(match):
        sign, key, spec = match.groups()
        value = keys.get(key.lower())
        if value is None:
            return "〈" + key + "〉"
        if isinstance(value, (int, float)):
            value *= -1 if sign else 1
            if spec and "%" in spec:
                places = len(spec.split(".")[-1].rstrip("%")) if "." in spec else 0
                return f"{value:.{places}%}"
            return f"{value:g}"
        return value

    return PLACEHOLDER.sub(replace, text)


def phase_number(phase):
    return int(phase[-1])


def interpolate(frames, level):
    before, after = frames[0], frames[-1]
    fraction = min(1, max(0, (level - before["level"]) / max(1, after["level"] - before["level"])))
    panel = {}
    for key, name in STATS.items():
        start, end = before["data"].get(key), after["data"].get(key)
        if start is None or end is None:
            panel[name] = None
            continue
        value = start + (end - start) * fraction
        panel[name] = math.floor(value + 0.5) if key in ("atk", "def", "maxHp", "blockCnt") else value
    return panel


def charm_description(item):
    return {
        "name": item.get("name"),
        "slot": item.get("talentIndex"),
        "condition": item.get("unlockCondition"),
        "potential": item.get("requiredPotentialRank"),
        "description": fmt(item.get("upgradeDescription") or item.get("description") or
                           item.get("additionalDescription") or item.get("overrideDescripton")),
        "params": params(item.get("blackboard")),
    }


def module_options(char_id, default_id, catalog, battle):
    ids = set(catalog.get("charEquip", {}).get(char_id, []))
    if default_id:
        ids.add(default_id)
    options = []
    for mid in sorted(ids):
        row = catalog.get("equipDict", {}).get(mid, {})
        if row.get("isSpecialEquip") or row.get("type") == "INITIAL" or not battle.get(mid):
            continue
        phases = []
        for phase in battle[mid]["phases"]:
            effects = []
            for part in phase["parts"]:
                for key in ("overrideTraitDataBundle", "addOrOverrideTalentDataBundle"):
                    for entry in (part.get(key) or {}).get("candidates") or []:
                        effects.append(charm_description(entry))
            phases.append({"level": phase["equipLevel"], "stats": params(phase["attributeBlackboard"]),
                           "effects": effects, "tokenStats": {
                               tid: params(values) for tid, values in phase.get("tokenAttributeBlackboard", {}).items()
                           }})
        options.append({"id": mid, "name": row.get("uniEquipName", mid), "levels": phases,
                        "type": row.get("typeName1", ""), "variant": row.get("typeName2", ""),
                        "source": EXCEL + "battle_equip_table.json"})
    return options


def skills_at(row, state, skill_table):
    skills = []
    for index, info in enumerate(row.get("skills") or []):
        if not info.get("skillId") or info["skillId"] not in skill_table:
            continue
        req = info["unlockCond"]
        if (phase_number(req["phase"]), req["level"]) > (state["phase"], state["actualLevel"]):
            continue
        levels = skill_table[info["skillId"]]["levels"]
        configured_level = state["skillLevel"]
        rank = min(len(levels), configured_level)
        if rank <= 0:
            continue
        skill = levels[rank - 1]
        sp = skill["spData"]
        values = params(skill.get("blackboard"))
        skills.append({"id": info["skillId"], "index": index, "name": skill["name"],
                       "level": rank, "description": fmt(skill.get("description"), values),
                       "activation": skill["skillType"], "recovery": sp["spType"],
                       "spCost": sp["spCost"], "initialSp": sp["initSp"], "spIncrement": sp.get("increment"),
                       "charges": sp["maxChargeTime"], "duration": skill["duration"], "params": values})
    return skills


def token_ids(row):
    return list(dict.fromkeys([
        tid for info in row.get("skills") or [] for tid in [info.get("overrideTokenKey")] if tid
    ] + [
        tid for talent in row.get("talents") or [] for c in talent.get("candidates") or []
        for tid in [c.get("tokenKey")] if tid
    ]))


def make_operator(shop, chess_id, row, cid, category, season, context):
    skill_table, catalog, battle = context
    backup = category == "backup"
    default_skill = shop["backupCharSkillIndex" if backup else "defaultSkillIndex"]
    default_module = shop["backupCharUniEquipId" if backup else "defaultUniEquipId"]
    states = {}
    for key, eid in (("initial", chess_id), ("elite", shop["goldenChessId"])):
        chess = season["charChessDataDict"][eid]
        status = chess["status"]
        wanted_phase = phase_number(status["evolvePhase"])
        phase = min(wanted_phase, len(row["phases"]) - 1)
        education = row["phases"][phase]
        actual_level = min(status["charLevel"], education["maxLevel"])
        traits = [{"id": g, "type": data["eventTypeDesc"], "trigger": data["eventType"],
                   "effectType": data["effectType"], "text": fmt(data["description"]),
                   "params": params(data.get("blackboard"))}
                  for g in (chess["garrisonIds"] or []) for data in [season["garrisonDataDict"][g]]]
        for trait in traits:
            grant = season["garrisonDataDict"].get(trait["params"].get("give_garrison_id"))
            if grant:
                trait["recipientTrait"] = {"id": trait["params"]["give_garrison_id"], "effectType": grant["effectType"],
                                           "text": fmt(grant["description"]), "params": params(grant["blackboard"])}
        talents = [[charm_description(c) for c in talent.get("candidates") or []
                    if (phase_number(c["unlockCondition"]["phase"]), c["unlockCondition"]["level"])
                    <= (phase, actual_level)] for talent in row.get("talents") or []]
        state = {"id": eid, "phase": phase, "requestedPhase": wanted_phase, "level": status["charLevel"],
                 "actualLevel": actual_level, "skillLevel": status["skillLevel"], "favorPoint": status["favorPoint"],
                 "moduleLevel": status["equipLevel"], "module": default_module, "defaultSkill": default_skill,
                 "panel": interpolate(education["attributesKeyFrames"], actual_level),
                 "bonds": chess["bondIds"] or [], "slots": chess["equipSlotNum"], "traits": traits,
                 "talents": [talent for talent in talents if talent]}
        if branch := [entry for entry in (row.get("trait") or {}).get("candidates", [])
                      if (phase_number(entry["unlockCondition"]["phase"]), entry["unlockCondition"]["level"])
                      <= (phase, actual_level)]:
            state["branchParams"] = params(branch[-1].get("blackboard"))
        state["skills"] = skills_at(row, state, skill_table)
        states[key] = state

    branch_id = row["subProfessionId"]
    tokens = token_ids(row)
    return {
        "id": (cid + "@" + chess_id) if backup else cid, "charId": cid, "slotId": chess_id,
        "replacementFor": shop["tmplId"] or shop["charId"] if backup else None,
        "name": WIKI_NAMES.get(cid, row["name"]), "stars": int(row["rarity"][-1]),
        "profession": CLASSES.get(row["profession"], row["profession"]),
        "branchId": branch_id, "branch": catalog.get("subProfDict", {}).get(branch_id, {}).get("subProfessionName", branch_id),
        "position": row["position"], "tier": shop["chessLevel"], "category": category,
        "states": states, "tokens": tokens, "professionTrait": fmt(row["description"]),
        "modules": module_options(cid, default_module, catalog, battle),
        "trust": interpolate(row["favorKeyFrames"], row["favorKeyFrames"][-1]["level"]) if row.get("favorKeyFrames") else {},
        "potentials": [{"text": fmt(r["description"]), "params": (r.get("buff") or {}).get("attributes")}
                       for r in row.get("potentialRanks") or []],
        "source": BASE + quote(WIKI_NAMES.get(cid, row["name"])), "collected": DATE, "verified": True,
    }


def diy_candidates(season, common, chars, custom_slots, operators, context):
    """Materialize possible six-star DIY choices with the player's ownership left to them."""
    used = {op["charId"] for op in operators if op["category"] != "backup"}
    system = set(season["constData"].get("systemCustomChar") or [])
    templates = {slot["tier"]: season["charShopChessDatas"][slot["id"]] for slot in custom_slots}
    core = {key: set(common["bondInfoDict"][key]["powerIdList"] or [])
            for key in season["bondInfoDict"] if common["bondInfoDict"][key]["bondType"] == "SEASON"}
    result = []
    for cid, char in chars.items():
        if (cid in used or not cid.startswith("char_") or not char.get("phases") or
                char.get("rarity") != "TIER_6" or
                (cid not in system and (char.get("isNotObtainable") or not char.get("itemObtainApproach")))):
            continue
        power = {value for value in (char.get("mainPower") or {}).values() if isinstance(value, str) and value}
        assigned = [key for key, values in core.items() if power & values] or [season["constData"]["fallbackBondId"]]
        for tier, template in sorted(templates.items()):
            shop = {**template, "charId": cid, "tmplId": None, "defaultUniEquipId": None}
            if cid in system:
                choices = [row for row in season["charShopChessDatas"].values()
                           if row.get("backupCharId") == cid and row["chessLevel"] == tier]
                if choices:
                    preset = choices[0]
                    shop.update(defaultSkillIndex=preset["backupCharSkillIndex"], defaultUniEquipId=preset["backupCharUniEquipId"])
            op = make_operator(shop, shop["chessId"], char, cid, "candidate", season, context)
            op["id"] = "diy" + str(tier) + "." + cid
            op["verified"] = False
            op["candidate"] = True
            for state in op["states"].values():
                state["bonds"] = assigned
                state["traits"] = []
            result.append(op)
    return result


def read_enemies(season, common):
    database = {entry["Key"]: entry["Value"] for entry in load("enemy_database", required=False).get("enemies", [])}
    selection = {}
    special_enemies = season["specialEnemyInfoDict"]
    disabled = {key for key, info in special_enemies.items() if info["randomWeight"] <= 0}
    for category, keys in season["enemyInfoDict"].items():
        for key in keys:
            if key not in disabled:
                selection.setdefault(key, {"group": category, "boss": False})
    for key, info in special_enemies.items():
        if info["randomWeight"] > 0:
            selection.setdefault(key, {"group": info["type"], "boss": False})
    for key in season["enemyRewardTypeDict"]:
        if key.startswith("enemy_") and key not in disabled:
            selection.setdefault(key, {"group": "BOUNTY", "boss": False})
    for key, row in season["bossInfoDict"].items():
        boss = common["bossInfoDict"].get(key, {})
        if boss.get("enemyId") and row.get("weight", 0):
            selection[boss["enemyId"]] = {"group": "BOSS", "boss": True,
                                          "hpByMode": row["bloodDataDict"],
                                          "hidden": row["isHidingBoss"], "bossKey": key}
    transforms = {
        "enemy_1521_dslily": {"atk": 480, "res": 40},
        "enemy_2124_dyjsfg": {"atk": 655},
        "enemy_9033_acdeer": {"def": 500, "res": 35, "atk": 650},
    }
    records = []
    fields = dict(STATS, epDamageResistance="elementRes", epResistance="injuryRes",
                  frozenImmune="frozenImmune", stunImmune="stunImmune",
                  massLevel="weight", levitateImmune="levitateImmune", sleepImmune="sleepImmune",
                  fearImmune="fearImmune")
    for key, fields_meta in selection.items():
        table = database.get(key, [])
        base = {}
        airborne = False
        enemy_grade = "NORMAL"
        first = table[0]["enemyData"] if table else {}
        name = (first.get("name") or {}).get("m_value") or key
        for entry in table:
            data = entry["enemyData"]
            level = entry["level"]
            attributes = data["attributes"]
            for label, field in fields.items():
                value = attributes.get(label, {})
                if value.get("m_defined"):
                    base[field] = value["m_value"]
            motion = data.get("motion", {})
            if motion.get("m_defined"):
                airborne = motion.get("m_value") == "FLY"
            grade = data.get("levelType", {})
            if grade.get("m_defined"):
                enemy_grade = grade.get("m_value")
            panel = {**base}
            season_boss = level == 0 and fields_meta["boss"]
            if season_boss:
                panel.update(transforms.get(key, {}))
            if "def" not in panel or "res" not in panel:
                continue
            records.append({"id": key + ":" + str(level), "key": key, "name": name, "level": level,
                            **fields_meta, "panel": panel, "airborne": airborne,
                            "elite": enemy_grade == "ELITE", "grade": enemy_grade, "source": BASE + quote(name),
                            "sourceTable": ENEMY_URL, "verified": True,
                            "scope": "season-boss-base" if season_boss else "template-base",
                            "collected": DATE})
    return records


def buffs(season, effect_id):
    return [{"key": row["key"], "params": params(row.get("blackboard"))}
            for row in season["effectBuffInfoDataDict"].get(effect_id, [])]


def make_catalog():
    activity = load("activity_table")
    common = activity["autoChessData"]
    version = common["versionInfoDict"][VERSION]
    assert version["activityId"] == SEASON and version["seasonName"] == "规程"
    season = activity["activity"]["AUTOCHESS"][SEASON][VERSION]
    chars = load("character_table")
    chars.update(load("char_patch_table")["patchChars"])
    catalog, skill_table, battle = load("uniequip_table"), load("skill_table"), load("battle_equip_table")
    context = (skill_table, catalog, battle)
    operators, custom, missing = [], [], []
    for chess_id, shop in season["charShopChessDatas"].items():
        cid = shop["tmplId"] or shop["charId"]
        if shop["chessType"] == "DIY":
            initial = season["charChessDataDict"][chess_id]
            elite = season["charChessDataDict"][shop["goldenChessId"]]
            custom.append({"id": chess_id, "tier": shop["chessLevel"], "stars": 6,
                           "states": {k: {**v["status"], "slots": v["equipSlotNum"], "bonds": v["bondIds"]}
                                      for k, v in [("initial", initial), ("elite", elite)]}})
            continue
        category = "special" if shop["isHidden"] else ("preset" if shop["chessType"] == "PRESET" else "slot")
        pairs = [(cid, category)]
        if category == "slot":
            pairs.append((shop["backupTmplId"] or shop["backupCharId"], "backup"))
        for char_id, kind in pairs:
            if char_id in chars and chars[char_id].get("phases"):
                operators.append(make_operator(shop, chess_id, chars[char_id], char_id, kind, season, context))
            else:
                missing.append({"slot": chess_id, "charId": char_id, "kind": kind})
    assert len(operators) == len({op["id"] for op in operators})
    operators.sort(key=lambda o: (o["tier"], o["slotId"], o["category"] == "backup"))
    bonds = [{
        "id": key, "name": row["name"],
        "category": "core" if common["bondInfoDict"][key]["bondType"] == "SEASON" else (
            "special" if row["noStack"] else "additional"),
        "minimum": row["activeCount"], "condition": row["activeCondition"], "template": row["activeConditionTemplate"],
        "parameters": row["activeParamList"], "stackable": not row["noStack"],
        "thresholds": season["effectDescParamDataDict"].get(row["effectId"], {}).get("bondPhaseCountList") or [],
        "thresholdType": season["effectDescParamDataDict"].get(row["effectId"], {}).get("phaseType"),
        "effects": buffs(season, row["effectId"]), "description": fmt(row["desc"]),
        "source": RECORD + "#S.W.E.E.P.盟约报告", "collected": DATE
    } for key, row in season["bondInfoDict"].items()]

    equipment = []
    shop_items = season["trapShopChessDatas"]
    combo_ids = {item["fuseResult"] for item in season["trapChessDataDict"].values() if item.get("canFuse")}
    for key, item in season["trapChessDataDict"].items():
        if item["itemType"] != "EQUIP":
            continue
        info = season["effectInfoDataDict"].get(item["effectId"]) or {}
        name = info.get("effectName") or chars.get(item["charId"], {}).get("name")
        if not name:
            missing.append({"equipment": key, "kind": "no name"})
            continue
        master_id = key[:-1] + "a" if item["isGolden"] else key
        equipment.append({
            "id": key, "family": master_id, "name": name, "trapId": item["charId"],
            "tier": shop_items.get(master_id, {}).get("itemLevel"),
            "quality": "combo" if key in combo_ids else "advanced" if item["isGolden"] else "base",
            "hidden": shop_items.get(master_id, {}).get("hideInShop", True), "price": item["purchasePrice"],
            "description": fmt(info.get("effectDesc")), "effects": buffs(season, item["effectId"]),
            "upgrade": item["upgradeChessId"],
            "consumable": bool(re.match(r"装备时.{0,10}销毁", fmt(info.get("effectDesc")))),
            "fuseWith": item["fuseWith"], "fuseResult": item["fuseResult"],
            "grantsBond": item["giveBondId"], "copiesEquipmentBonds": item["canGiveBond"],
            "source": RECORD, "collected": DATE,
        })
    equipment.sort(key=lambda e: (e["tier"] or 99, e["family"], e["id"]))
    strategies = [{"id": key, "name": common["bandDataDict"].get(key, {}).get("bandName") or key,
                   "description": fmt(row["bandDesc"]), "type": row["bandType"], "hp": row["totalHp"],
                   "effects": buffs(season, row["effectId"]),
                   "unavailableModes": row["inactiveModeIdList"] or [],
                   "source": RECORD + "#S.W.E.E.P.策略报告"}
                  for key, row in season["bandDataListDict"].items()]
    strategy_effects = {value for strategy in strategies for effect in strategy["effects"]
                        for key, value in effect["params"].items()
                        if key.startswith("bondeffect_") and isinstance(value, str)
                        and value in season["effectBuffInfoDataDict"]}
    candidates = diy_candidates(season, common, chars, custom, operators, context)
    tokens = {}
    special_tokens = {key for key, row in chars.items() if row["name"] in ("“一个小节”", "“一个乐部”", "“不眠雪山”")}
    for key in sorted({t for op in operators + candidates for t in op["tokens"]} | special_tokens):
        row = chars.get(key)
        if row and row.get("phases"):
            tokens[key] = {"id": key, "name": row["name"], "trait": fmt(row["description"]),
                           "phases": [{"level": p["maxLevel"], "panel": interpolate(p["attributesKeyFrames"], 1)}
                                      for p in row["phases"]],
                           "source": BASE + quote(row["name"])}
            if key == "token_10073_morphs_ghost":
                tokens[key]["panels"] = [
                    [{"level": f["level"], **interpolate([f], f["level"])} for f in phase["attributesKeyFrames"]]
                    for phase in row["phases"]
                ]
            if key in ("token_10026_bgsnow_subbow", "token_10040_siege2_vlion"):
                tokens[key]["output"] = {
                    "panels": [[{"level": f["level"], **interpolate([f], f["level"]),
                                 "respawn": f["data"]["respawnTime"]} for f in phase["attributesKeyFrames"]]
                               for phase in row["phases"]],
                    "skills": [[{"params": params(level["blackboard"]), "duration": level["duration"]}
                               for level in context[0].get(s["skillId"], {}).get("levels", [])]
                              for s in row.get("skills") or []],
                    "life": params(row["talents"][0]["candidates"][-1]["blackboard"])["interval"]
                    if key == "token_10026_bgsnow_subbow" else None,
                    "defDebuffs": [charm_description(entry) for entry in row["talents"][1]["candidates"]]
                    if key == "token_10026_bgsnow_subbow" else [],
                    "sourceTable": EXCEL + "character_table.json",
                    "skillTable": EXCEL + "skill_table.json",
                }
            if key == "token_10035_wisdel_wward":
                skill = context[0]["sktok_wisdel_wward"]["levels"][0]
                tokens[key]["offenseData"] = {
                    "attackFrames": [[{"level": frame["level"], "atk": frame["data"]["atk"]}
                                      for frame in phase["attributesKeyFrames"]] for phase in row["phases"]],
                    "spCost": skill["spData"]["spCost"], "initialSp": skill["spData"]["initSp"],
                    "params": params(skill["blackboard"]),
                    "sources": [EXCEL + "character_table.json", EXCEL + "skill_table.json"],
                }
    special = {"enemy_9024_acsgnt", "enemy_9025_aclts", "enemy_9026_acltm"}
    for entry in load("enemy_database", required=False).get("enemies", []):
        if entry["Key"] not in special:
            continue
        row = entry["Value"][0]["enemyData"]
        name = row["name"]["m_value"]
        panel = {STATS[key]: value["m_value"] for key, value in row["attributes"].items()
                 if key in STATS and value["m_defined"]}
        tokens[entry["Key"]] = {"id": entry["Key"], "name": name, "source": BASE + quote(name),
                                "sourceTable": ENEMY_URL, "phases": [{"level": 0, "panel": panel}],
                                "params": params(row.get("talentBlackboard")), "spData": row.get("spData"),
                                "skills": [{"key": skill["prefabKey"], "cooldown": skill["cooldown"],
                                            "initialCooldown": skill["initCooldown"], "spCost": skill["spCost"],
                                            "params": params(skill.get("blackboard"))} for skill in row.get("skills") or []],
                                "trait": "卫戍协议·规程的盟约单位"}
    modes = [{"id": key, "name": row["name"], "activeBonds": row["activeBondIdList"] or [],
              "inactiveBonds": row["inactiveBondIdList"] or []}
             for key, row in season["modeDataDict"].items()]
    record_path = CACHE / "record.html"
    revision = re.search(rb'"wgRevisionId":(\d+)', record_path.read_bytes()) if record_path.exists() else None
    return {
        "schema": 1, "meta": {"wikiRevision": int(revision[1]) if revision else None, "name": "卫戍协议·规程", "sequence": "序列Ⅰ", "id": VERSION, "season": SEASON,
                              "date": DATE, "patch": PATCH_VERSION, "previousConfigId": "V3_1", "missing": missing,
                              "sources": [BASE + "卫戍协议·规程", RECORD, UPDATE_RECORD, BASE + "游戏数据基础",
                                          BASE + "卫戍协议/帮助v2", "https://static.prts.wiki/app/spdatabase/index.html",
                                          EXCEL + "activity_table.json", EXCEL + "character_table.json",
                                          EXCEL + "skill_table.json", EXCEL + "char_patch_table.json",
                                          EXCEL + "uniequip_table.json", EXCEL + "battle_equip_table.json", ENEMY_URL]},
        "operators": operators, "customSlots": custom, "customCandidates": candidates,
        "bonds": bonds, "equipment": equipment,
        "strategies": strategies, "enemies": read_enemies(season, common), "tokens": tokens, "modes": modes,
        "cultivation": [dict(phase=phase_number(r["evolvePhase"]), level=r["charLevel"],
                             atk=r["atkPer"]/100, hp=r["hpPer"]/100, defense=r["defPer"]/100)
                        for r in reversed(common["cultivateEffectList"])],
        "skillTriggers": common["skillTriggerDataList"],
        "strategyBondEffects": {key: buffs(season, key) for key in sorted(strategy_effects)},
    }


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--date", default=DATE, type=lambda value: date.fromisoformat(value).isoformat(),
                        help="Date of the public snapshot (YYYY-MM-DD)")
    DATE = parser.parse_args().date
    snapshot = make_catalog()
    folder = ROOT / "data"
    folder.mkdir(exist_ok=True)
    (folder / "season.json").write_text(
        json.dumps(snapshot, ensure_ascii=False, separators=(",", ":"), sort_keys=False) + "\n", encoding="utf-8")
    manifest = {p.name: {"bytes": p.stat().st_size, "sha256": hashlib.sha256(p.read_bytes()).hexdigest()}
                for p in sorted(CACHE.glob("*")) if p.suffix in (".json", ".html")}
    (folder / "source-manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(Counter(op["category"] for op in snapshot["operators"]))
    for group in ("operators", "customSlots", "customCandidates", "bonds", "equipment", "strategies", "enemies", "tokens"):
        print(group, len(snapshot[group]))
    print("Missing:", snapshot["meta"]["missing"])
