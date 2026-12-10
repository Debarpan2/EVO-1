import type { YoloDetectedObject, YoloScanSession } from "../types/yolo";

/**
 * Dedicated post-detection E-Waste management stream engine.
 *
 * IMPORTANT ARCHITECTURE GUARANTEE:
 * This module operates STRICTLY AFTER the existing YOLO + Gemini detection
 * and classification pipeline finishes. It never alters model inference,
 * thresholds, prompts, bounding boxes, or the 8 canonical waste categories.
 */

export const EWASTE_STORAGE_KEY = "ecosort_ewaste_records_v1";

export type EWasteSubcategoryId =
  | "mobile_devices"
  | "computers_peripherals"
  | "audio_equipment"
  | "electronic_accessories"
  | "circuit_boards"
  | "small_appliances"
  | "other_electronics";

export type EWasteManagementStatus =
  | "newly_detected"
  | "awaiting_management"
  | "reuse_considered"
  | "sent_for_repair"
  | "submitted_for_collection"
  | "recycled"
  | "completed";

export type EWasteUsabilityState = "discarded_ewaste" | "uncertain_usability";

export type EWasteDetectionUsabilityStatus =
  | EWasteUsabilityState
  | "not_ewaste";

export interface EWasteDetectionMetadata {
  isEWaste: boolean;
  usabilityStatus: EWasteDetectionUsabilityStatus;
  subcategory: EWasteSubcategoryId;
  materialSummary: string;
  containsBattery: boolean;
}

export function coerceEWasteUsabilityStatus(
  raw?: string | null
): EWasteDetectionUsabilityStatus {
  const normalized = (raw || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (normalized === "discarded_ewaste" || normalized === "discarded") {
    return "discarded_ewaste";
  }
  if (
    normalized === "uncertain_usability" ||
    normalized === "uncertain" ||
    normalized === "usable_or_uncertain"
  ) {
    return "uncertain_usability";
  }
  return "not_ewaste";
}

export function coerceEWasteSubcategory(
  raw?: string | null
): EWasteSubcategoryId {
  const normalized = (raw || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (
    normalized === "mobile_devices" ||
    normalized.includes("mobile") ||
    normalized.includes("phone")
  ) {
    return "mobile_devices";
  }
  if (
    normalized === "computers_peripherals" ||
    normalized.includes("computer") ||
    normalized.includes("laptop") ||
    normalized.includes("peripheral")
  ) {
    return "computers_peripherals";
  }
  if (
    normalized === "audio_equipment" ||
    normalized.includes("audio") ||
    normalized.includes("headphone") ||
    normalized.includes("speaker")
  ) {
    return "audio_equipment";
  }
  if (
    normalized === "electronic_accessories" ||
    normalized.includes("accessor") ||
    normalized.includes("charger") ||
    normalized.includes("cable") ||
    normalized.includes("battery")
  ) {
    return "electronic_accessories";
  }
  if (
    normalized === "circuit_boards" ||
    normalized.includes("circuit") ||
    normalized.includes("pcb") ||
    normalized.includes("board")
  ) {
    return "circuit_boards";
  }
  if (normalized === "small_appliances" || normalized.includes("appliance")) {
    return "small_appliances";
  }
  return "other_electronics";
}

export interface EWasteSubcategoryMeta {
  id: EWasteSubcategoryId;
  label: string;
  labelBn: string;
  shortLabel: string;
  description: string;
  accentColor: string;
}

export const EWASTE_SUBCATEGORIES: readonly EWasteSubcategoryMeta[] = [
  {
    id: "mobile_devices",
    label: "Mobile devices",
    labelBn: "মোবাইল ডিভাইস",
    shortLabel: "Mobile",
    description: "Smartphones, feature phones, tablets, smartwatches, e-readers.",
    accentColor: "#0EA5E9",
  },
  {
    id: "computers_peripherals",
    label: "Computers and peripherals",
    labelBn: "কম্পিউটার ও পেরিফেরাল",
    shortLabel: "Computers",
    description: "Laptops, desktops, monitors, keyboards, mice, printers, routers.",
    accentColor: "#6366F1",
  },
  {
    id: "audio_equipment",
    label: "Audio equipment",
    labelBn: "অডিও যন্ত্রপাতি",
    shortLabel: "Audio",
    description: "Headphones, earphones, earbuds, speakers, microphones, audio players.",
    accentColor: "#8B5CF6",
  },
  {
    id: "electronic_accessories",
    label: "Electronic accessories",
    labelBn: "ইলেকট্রনিক অনুষঙ্গ",
    shortLabel: "Accessories",
    description: "Chargers, power adapters, USB/HDMI cables, power banks, remotes.",
    accentColor: "#14B8A6",
  },
  {
    id: "circuit_boards",
    label: "Circuit boards and components",
    labelBn: "সার্কিট বোর্ড ও যন্ত্রাংশ",
    shortLabel: "Circuits",
    description: "PCBs, motherboards, RAM, microchips, internal electronic modules.",
    accentColor: "#D97706",
  },
  {
    id: "small_appliances",
    label: "Small electronic appliances",
    labelBn: "ছোট ইলেকট্রনিক যন্ত্র",
    shortLabel: "Appliances",
    description: "Electric kettles, toasters, irons, hair dryers, blenders, fans, lamps.",
    accentColor: "#EC4899",
  },
  {
    id: "other_electronics",
    label: "Other electronic equipment",
    labelBn: "অন্যান্য ইলেকট্রনিক সামগ্রী",
    shortLabel: "Other E-Waste",
    description: "Cameras, calculators, gaming consoles, electronic toys, smart devices.",
    accentColor: "#64748B",
  },
] as const;

export const EWASTE_SUBCATEGORY_MAP: Record<EWasteSubcategoryId, EWasteSubcategoryMeta> =
  Object.fromEntries(EWASTE_SUBCATEGORIES.map((s) => [s.id, s])) as Record<
    EWasteSubcategoryId,
    EWasteSubcategoryMeta
  >;

export interface EWasteStatusMeta {
  id: EWasteManagementStatus;
  label: string;
  labelBn: string;
  requiresConfirmation: boolean;
  isRecycledOutcome: boolean;
  isAwaitingAction: boolean;
}

export const EWASTE_STATUS_LIST: readonly EWasteStatusMeta[] = [
  {
    id: "newly_detected",
    label: "Newly Detected",
    labelBn: "নতুন শনাক্ত",
    requiresConfirmation: false,
    isRecycledOutcome: false,
    isAwaitingAction: true,
  },
  {
    id: "awaiting_management",
    label: "Awaiting Management",
    labelBn: "ব্যবস্থাপনার অপেক্ষায়",
    requiresConfirmation: false,
    isRecycledOutcome: false,
    isAwaitingAction: true,
  },
  {
    id: "reuse_considered",
    label: "Reuse Considered",
    labelBn: "পুনর্ব্যবহার বিবেচিত",
    requiresConfirmation: false,
    isRecycledOutcome: false,
    isAwaitingAction: false,
  },
  {
    id: "sent_for_repair",
    label: "Sent for Repair",
    labelBn: "মেরামতের জন্য প্রেরিত",
    requiresConfirmation: false,
    isRecycledOutcome: false,
    isAwaitingAction: false,
  },
  {
    id: "submitted_for_collection",
    label: "Submitted for Collection",
    labelBn: "সংগ্রহ কেন্দ্রে জমা",
    requiresConfirmation: true,
    isRecycledOutcome: true,
    isAwaitingAction: false,
  },
  {
    id: "recycled",
    label: "Recycled",
    labelBn: "রিসাইকেল সম্পন্ন",
    requiresConfirmation: true,
    isRecycledOutcome: true,
    isAwaitingAction: false,
  },
  {
    id: "completed",
    label: "Completed",
    labelBn: "সম্পন্ন",
    requiresConfirmation: true,
    isRecycledOutcome: true,
    isAwaitingAction: false,
  },
] as const;

export const EWASTE_STATUS_MAP: Record<EWasteManagementStatus, EWasteStatusMeta> =
  Object.fromEntries(EWASTE_STATUS_LIST.map((s) => [s.id, s])) as Record<
    EWasteManagementStatus,
    EWasteStatusMeta
  >;

export interface EWasteGuidance {
  primaryRecommendation: string;
  options: string[];
  safetyNotice: string;
  dataPrivacyNote?: string;
}

export interface EWasteRecord {
  id: string;
  dedupeKey: string;
  objectId: string;
  objectName: string;
  detectedClass: string;
  subcategory: EWasteSubcategoryId;
  usabilityState: EWasteUsabilityState;
  containsBatteryLikely: boolean;
  confidence: number;
  box2d: [number, number, number, number];
  scanSessionId: string;
  batchId?: string;
  imageLabel: string;
  imageThumbnailDataUrl: string;
  materialSummary: string;
  conditionNotes?: string;
  detectedAtIso: string;
  detectedAtLabel: string;
  status: EWasteManagementStatus;
  statusUpdatedAtIso?: string;
  userConfirmedRecycled: boolean;
  guidance: EWasteGuidance;
}

export interface EWasteClassificationMatch {
  isEWaste: boolean;
  subcategory: EWasteSubcategoryId;
  usabilityState: EWasteUsabilityState;
  containsBatteryLikely: boolean;
  matchedSignal: string;
}

/**
 * Strict negative exclusions so ordinary packaging, containers, paper,
 * glass, metal cans, textiles, and organic food waste are NEVER routed into E-Waste.
 */
const NON_EWASTE_EXCLUSION_PATTERNS: readonly RegExp[] = [
  /\b(plastic\s+bottle|water\s+bottle|pet\s+bottle|hdpe\s+bottle|soda\s+bottle|shampoo\s+bottle|detergent\s+bottle|milk\s+jug|beverage\s+bottle|glass\s+bottle|wine\s+bottle)\b/i,
  /\b(aluminium\s+can|aluminum\s+can|soda\s+can|tin\s+can|beverage\s+can|food\s+can|metal\s+can|beer\s+can|aerosol\s+can)\b/i,
  /\b(glass\s+jar|mason\s+jar|jam\s+jar|pickle\s+jar|glass\s+cup|wine\s+glass|drinking\s+glass|ceramic\s+mug)\b/i,
  /\b(cardboard\s+box|corrugated\s+box|shipping\s+box|pizza\s+box|cereal\s+box|egg\s+carton|carton\s+box|shoe\s+box|paper\s+bag|cardboard\s+tube)\b/i,
  /\b(newspaper|magazine|notebook|office\s+paper|paper\s+sheet|receipt|flyer|leaflet|tissue\s+paper|paper\s+cup|paper\s+plate|envelope|scrap\s+paper)\b/i,
  /\b(banana\s+peel|orange\s+peel|apple\s+core|food\s+scrap|vegetable\s+peel|coffee\s+ground|tea\s+bag|organic\s+waste|compost|fruit\s+peel|leftover\s+food|egg\s+shell)\b/i,
  /\b(t-shirt|shirt|jeans|denim|trouser|fabric\s+scrap|clothing|garment|cotton\s+rag|towel|shoe|sneaker|sock|curtain|bedsheet|textile)\b/i,
  /\b(plastic\s+bag|polythene|wrapper|chip\s+bag|plastic\s+cup|plastic\s+tray|food\s+container|takeaway\s+box|styrofoam|foam\s+cup|plastic\s+straw|bottle\s+cap)\b/i,
];

interface SubcategoryMatcher {
  subcategory: EWasteSubcategoryId;
  pattern: RegExp;
  batteryLikely?: boolean;
}

const EWASTE_MATCHERS: readonly SubcategoryMatcher[] = [
  {
    subcategory: "circuit_boards",
    pattern:
      /\b(circuit\s*board|printed\s*circuit|pcb|motherboard|mainboard|logic\s*board|microchip|microcontroller|integrated\s*circuit|electronic\s*component|transistor|capacitor|resistor|graphics\s*card|gpu|cpu\s*chip|ram\s*module|ram\s*stick|ssd|hard\s*drive|hdd|circuitry|arduino|raspberry\s*pi)\b/i,
    batteryLikely: false,
  },
  {
    subcategory: "mobile_devices",
    pattern:
      /\b(smartphone|smart\s*phone|mobile\s*phone|cell\s*phone|cellphone|iphone|android\s*phone|feature\s*phone|tablet|ipad|smartwatch|smart\s*watch|fitness\s*tracker|e-reader|kindle|handheld\s*phone)\b/i,
    batteryLikely: true,
  },
  {
    subcategory: "computers_peripherals",
    pattern:
      /\b(laptop|notebook\s*computer|macbook|chromebook|desktop\s*computer|desktop\s*pc|computer\s*tower|computer\s*monitor|lcd\s*monitor|led\s*monitor|display\s*monitor|computer\s*keyboard|mechanical\s*keyboard|wireless\s*keyboard|keyboard|computer\s*mouse|optical\s*mouse|wireless\s*mouse|trackpad|printer|inkjet\s*printer|laser\s*printer|scanner\s*device|wi-fi\s*router|wifi\s*router|network\s*router|router|modem|network\s*switch|webcam|external\s*drive|usb\s*flash\s*drive|pen\s*drive|docking\s*station)\b/i,
    batteryLikely: false,
  },
  {
    subcategory: "audio_equipment",
    pattern:
      /\b(headphone|headphones|earphone|earphones|earbud|earbuds|airpod|airpods|headset|bluetooth\s*speaker|smart\s*speaker|speaker|soundbar|subwoofer|microphone|mp3\s*player|audio\s*amplifier|stereo\s*receiver|radio\s*receiver|walkman)\b/i,
    batteryLikely: false,
  },
  {
    subcategory: "electronic_accessories",
    pattern:
      /\b(phone\s*charger|laptop\s*charger|wall\s*charger|usb\s*charger|charger|power\s*adapter|ac\s*adapter|power\s*brick|power\s*bank|powerbank|charging\s*cable|usb\s*cable|hdmi\s*cable|ethernet\s*cable|audio\s*cable|power\s*cord|power\s*cable|extension\s*cord|power\s*strip|surge\s*protector|electronic\s*cable|tangled\s*cables|wire\s*bundle|remote\s*control|tv\s*remote|ac\s*remote|lithium\s*battery|rechargeable\s*battery|battery\s*pack|aa\s*battery|aaa\s*battery|button\s*cell|coin\s*battery|electronics\s*adapter|dongle|usb\s*hub)\b/i,
    batteryLikely: false,
  },
  {
    subcategory: "small_appliances",
    pattern:
      /\b(electric\s*kettle|toaster|microwave|coffee\s*maker|espresso\s*machine|blender|food\s*processor|mixer\s*grinder|electric\s*iron|steam\s*iron|hair\s*dryer|hair\s*straightener|electric\s*shaver|trimmer|electric\s*toothbrush|vacuum\s*cleaner|desk\s*fan|table\s*fan|space\s*heater|air\s*purifier|humidifier|led\s*bulb|cfl\s*bulb|fluorescent\s*tube|desk\s*lamp|electronic\s*appliance|small\s*appliance|kitchen\s*appliance|rice\s*cooker|induction\s*cooktop)\b/i,
    batteryLikely: false,
  },
  {
    subcategory: "other_electronics",
    pattern:
      /\b(e-waste|ewaste|electronic\s*waste|electronic\s*device|electronic\s*equipment|electronic\s*gadget|electronic\s*toy|rc\s*car|drone|digital\s*camera|dslr|camcorder|action\s*camera|projector|television|tv\s*set|set-top\s*box|game\s*console|gaming\s*console|game\s*controller|joystick|calculator|digital\s*clock|alarm\s*clock|smart\s*thermostat|smoke\s*detector|electronic\s*scale|weighing\s*scale|solar\s*panel|ups\s*unit|voltage\s*stabilizer)\b/i,
    batteryLikely: false,
  },
];

const BATTERY_KEYWORDS_PATTERN =
  /\b(battery|batteries|lithium|li-ion|power\s*bank|powerbank|smartphone|mobile\s*phone|cell\s*phone|tablet|ipad|laptop|macbook|smartwatch|fitness\s*tracker|earbud|airpod|wireless\s*headphone|bluetooth\s*speaker|cordless|rechargeable|electric\s*toothbrush|shaver|trimmer|drone|e-reader|ups)\b/i;

const DISCARDED_CONDITION_PATTERN =
  /\b(broken|cracked|shattered|damaged|burnt|burned|dead|defective|faulty|old|obsolete|discarded|scrap|e-waste|ewaste|tangled|frayed|cut\s*wire|corroded|unusable|non-working|outdated|recycl|dispos|waste|trashed|junk|torn)\b/i;

const INTACT_USABLE_HINT_PATTERN =
  /\b(new|intact|working|functional|clean\s*condition|good\s*condition|in\s*use|desk\s*setup|active)\b/i;

/**
 * Pure post-detection E-Waste validator.
 * Evaluates an already-detected object from the existing YOLO + Gemini scan.
 */
export function classifyEWasteFromObject(
  obj: Pick<YoloDetectedObject, "detectedClass" | "displayLabel" | "category" | "analysis" | "confidence">
): EWasteClassificationMatch | null {
  const title = (obj.analysis?.refinedTitle || obj.displayLabel || "").trim();
  const detectedClass = (obj.detectedClass || "").trim();
  const materialType = (obj.analysis?.materialType || "").trim();
  const materialDetails = (obj.analysis?.materialDetails || "").trim();
  const wasteClassification = (obj.analysis?.wasteClassification || "").trim();
  const extraNotes = [
    obj.analysis?.uncertaintyNote,
    obj.analysis?.specialCollectionNote,
    obj.analysis?.hazardousWarning,
  ]
    .filter((s): s is string => Boolean(s && s.trim()))
    .join(" ");

  // Primary identity text determines what the object actually IS
  const primaryText = `${title} ${detectedClass}`.trim();
  const fullContextText =
    `${primaryText} ${materialType} ${materialDetails} ${wasteClassification} ${extraNotes}`.trim();

  if (!primaryText) return null;

  // Hard exclusion: never misclassify standard packaging, bottles, cans, glass, paper, organic, or textiles
  // unless the primary object name explicitly states an electronic item.
  const isPrimaryExcluded = NON_EWASTE_EXCLUSION_PATTERNS.some((rx) => rx.test(primaryText));
  if (isPrimaryExcluded) {
    return null;
  }

  // Match against specific electronic subcategories using existing detection labels & material metadata
  const matchedPrimary = EWASTE_MATCHERS.find((m) => m.pattern.test(primaryText));
  const matchedMaterial =
    !matchedPrimary &&
    (obj.category === "Other" || obj.category === "Metal" || obj.category === "Plastic" || !obj.category)
      ? EWASTE_MATCHERS.find((m) => m.pattern.test(`${primaryText} ${materialType}`))
      : undefined;

  const isExplicitElectronicClassification =
    /^electronic\s*waste$/i.test(wasteClassification) ||
    /\be-?waste\b/i.test(wasteClassification);

  const matched =
    matchedPrimary ??
    matchedMaterial ??
    (isExplicitElectronicClassification &&
    !NON_EWASTE_EXCLUSION_PATTERNS.some((rx) => rx.test(fullContextText))
      ? {
          subcategory: "other_electronics" as EWasteSubcategoryId,
          pattern: /.*/,
          batteryLikely: false,
        }
      : undefined);

  if (!matched) {
    return null;
  }

  // Guard against false positives on standalone "mouse" (animal) vs computer mouse when context is organic
  if (
    /\bmouse\b/i.test(primaryText) &&
    !/\b(computer|optical|wireless|usb|bluetooth|electronic|gaming|peripheral|desk|keyboard|laptop|pc)\b/i.test(
      fullContextText
    ) &&
    obj.category === "Organic"
  ) {
    return null;
  }

  // Guard against generic "can" / "bottle" / "box" sneaking in via material notes
  if (!matchedPrimary && NON_EWASTE_EXCLUSION_PATTERNS.some((rx) => rx.test(fullContextText))) {
    return null;
  }

  const containsBatteryLikely =
    Boolean(matched.batteryLikely) || BATTERY_KEYWORDS_PATTERN.test(fullContextText);

  // Determine usability uncertainty transparently:
  // If damage/scrap/discarded cues exist (or it is loose circuit boards/cables/batteries), mark as discarded_ewaste.
  // If it's a consumer device (phone, laptop, keyboard, headphones, appliance) with no clear damage cue,
  // flag as uncertain_usability so the user can choose Reuse/Repair vs Recycling rather than forcing disposal.
  const hasDiscardedSignal = DISCARDED_CONDITION_PATTERN.test(fullContextText);
  const hasIntactHint = INTACT_USABLE_HINT_PATTERN.test(fullContextText);
  const inherentlyComponentOrAccessory =
    matched.subcategory === "circuit_boards" ||
    /\b(cable|cord|wire|battery|bulb|tube|adapter|charger)\b/i.test(primaryText);

  const usabilityState: EWasteUsabilityState =
    hasDiscardedSignal && !hasIntactHint
      ? "discarded_ewaste"
      : inherentlyComponentOrAccessory && !hasIntactHint
        ? "discarded_ewaste"
        : "uncertain_usability";

  return {
    isEWaste: true,
    subcategory: matched.subcategory,
    usabilityState,
    containsBatteryLikely,
    matchedSignal: title || detectedClass,
  };
}

/**
 * Generates safe, practical, object-specific E-Waste management recommendations.
 * Strictly prohibits hazardous DIY dismantling, burning, crushing, opening batteries,
 * or chemical extraction.
 */
export function buildSafeEWasteGuidance(params: {
  subcategory: EWasteSubcategoryId;
  objectName: string;
  containsBatteryLikely: boolean;
  usabilityState: EWasteUsabilityState;
}): EWasteGuidance {
  const { subcategory, objectName, containsBatteryLikely, usabilityState } = params;
  const lower = objectName.toLowerCase();

  const batterySafety =
    "Keep the device intact and store it in a cool, dry place away from heat or moisture. Never puncture, crush, burn, open the battery casing, or place battery-powered electronics in regular household bins.";
  const generalSafety =
    "Keep electronic items dry and intact until drop-off. Never dismantle circuit boards by hand, burn plastics/cables, crush components, or apply chemicals to recover metals.";

  const usabilityLead =
    usabilityState === "uncertain_usability"
      ? "Confirm whether this item still works before recycling—extending device life through reuse or certified repair has the highest environmental benefit. "
      : "";

  if (subcategory === "mobile_devices") {
    return {
      primaryRecommendation: `${usabilityLead}Back up personal files, sign out of accounts, perform a factory reset, remove SIM/SD cards, and route the device through a brand trade-in, certified refurbisher, or authorised e-waste drop-off point.`,
      options: [
        "Reuse or donate via a certified refurbishment programme if functional",
        "Check authorised repair centres for screen or battery replacement",
        "Use manufacturer or telecom retailer take-back / trade-in schemes",
        "Deliver intact to a certified e-waste collection centre for safe material recovery",
      ],
      safetyNotice: batterySafety,
      dataPrivacyNote:
        "Back up important data, sign out of cloud accounts, remove SIM/microSD cards, and factory-reset before handoff.",
    };
  }

  if (subcategory === "computers_peripherals") {
    const isStorageCapable = /\b(laptop|desktop|pc|macbook|chromebook|computer|drive|ssd|hdd|tablet)\b/i.test(
      lower
    );
    return {
      primaryRecommendation: `${usabilityLead}${
        isStorageCapable
          ? "Back up files and securely wipe storage before passing the computer to a refurbisher, authorised repair shop, manufacturer take-back scheme, or certified ITAD / e-waste recycler."
          : "Test whether the peripheral still functions for reuse or donation; if non-functional, bring it intact to an electronics retailer take-back bin or authorised e-waste recycling centre."
      }`,
      options: [
        "Evaluate reuse, school/community donation, or certified refurbishment",
        "Consult an authorised technician if a minor repair restores usability",
        "Use OEM / electronics retailer take-back programmes",
        "Drop off intact at an authorised municipal or certified e-waste facility",
      ],
      safetyNotice: containsBatteryLikely ? batterySafety : generalSafety,
      dataPrivacyNote: isStorageCapable
        ? "Back up personal files and perform a full factory reset or certified data wipe before transfer."
        : undefined,
    };
  }

  if (subcategory === "circuit_boards") {
    return {
      primaryRecommendation:
        "Place loose circuit boards or electronic modules in a dry protective bag or box and deliver them directly to an authorised e-waste recycler so precious metals and solder are recovered safely in licensed facilities.",
      options: [
        "Store intact in a dry container separate from household recyclables",
        "Deliver to a certified e-waste or hazardous-electronics collection depot",
        "Check university, maker-space, or OEM component take-back programmes",
      ],
      safetyNotice:
        "Handle circuit boards by the edges and wash hands after handling. Never attempt DIY desoldering, burning, crushing, or acid/chemical metal extraction.",
    };
  }

  if (subcategory === "electronic_accessories") {
    const isBatteryItem = /\b(battery|power\s*bank|powerbank|cell)\b/i.test(lower);
    return {
      primaryRecommendation: isBatteryItem
        ? "Tape over exposed battery terminals with non-conductive tape if loose, keep dry, and deposit at a dedicated battery or authorised e-waste drop-off bin."
        : `${usabilityLead}Coil undamaged chargers, adapters, or cables for reuse or donation; deliver frayed, faulty, or obsolete cables and adapters intact to an electronics take-back bin or certified e-waste centre.`,
      options: [
        "Keep working chargers/cables as spares or donate to community reuse hubs",
        "Use electronics retailer or supermarket cable & battery collection bins",
        "Drop off faulty adapters and cords intact at an authorised e-waste centre",
      ],
      safetyNotice:
        containsBatteryLikely || isBatteryItem
          ? batterySafety
          : "Unplug and keep cables intact—never strip insulation by burning wires to extract copper.",
    };
  }

  if (subcategory === "audio_equipment") {
    return {
      primaryRecommendation: `${usabilityLead}Check whether earpads, cables, or connectors can be repaired for continued use; otherwise deliver headphones, earbuds, or speakers intact to an authorised e-waste drop-off point.`,
      options: [
        "Consider repair (replacement earpads/cables) or reuse if working",
        "Return through manufacturer or electronics store take-back schemes",
        "Drop off intact at an authorised e-waste recycling facility",
      ],
      safetyNotice: containsBatteryLikely ? batterySafety : generalSafety,
    };
  }

  if (subcategory === "small_appliances") {
    return {
      primaryRecommendation: `${usabilityLead}Unplug, allow to cool completely, and remove any detachable food/water residues; explore authorised repair or reuse first, or deliver the intact appliance to a certified WEEE / e-waste collection centre.`,
      options: [
        "Repair via an authorised appliance technician or community repair café",
        "Donate clean, working small appliances to local reuse charities",
        "Use retailer take-back when replacing an appliance",
        "Deliver intact to a municipal WEEE or certified e-waste drop-off centre",
      ],
      safetyNotice: containsBatteryLikely ? batterySafety : generalSafety,
    };
  }

  return {
    primaryRecommendation: `${usabilityLead}Keep this electronic item separate from regular household bins and route it through reuse, authorised repair, manufacturer take-back, or a certified e-waste collection facility.`,
    options: [
      "Reuse or donate if safe and functional",
      "Explore authorised repair or refurbishment",
      "Use brand/retailer take-back or certified e-waste collection centres",
    ],
    safetyNotice: containsBatteryLikely ? batterySafety : generalSafety,
  };
}

/**
 * Extracts deduplicated, validated E-Waste records strictly AFTER a completed
 * YOLO + Gemini scan session. Never fabricates detections.
 */
export function extractValidatedEWasteRecordsFromSession(
  session: YoloScanSession,
  batchId?: string
): EWasteRecord[] {
  if (!session || !Array.isArray(session.objects) || session.objects.length === 0) {
    return [];
  }

  const results: EWasteRecord[] = [];
  const seenKeys = new Set<string>();

  for (const obj of session.objects) {
    const match = classifyEWasteFromObject(obj);
    if (!match) continue;

    const objectName = (obj.analysis?.refinedTitle || obj.displayLabel || obj.detectedClass).trim();
    const dedupeKey = `${session.id}::${obj.objectId}::${objectName.toLowerCase()}`;
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    const materialSummary = [obj.analysis?.materialType, obj.analysis?.materialDetails]
      .filter((part): part is string => Boolean(part && part.trim()))
      .join(" — ") || "Electronic equipment / mixed electronic materials";

    const guidance = buildSafeEWasteGuidance({
      subcategory: match.subcategory,
      objectName,
      containsBatteryLikely: match.containsBatteryLikely,
      usabilityState: match.usabilityState,
    });

    results.push({
      id: `ewaste-${session.id}-${obj.objectId}`,
      dedupeKey,
      objectId: obj.objectId,
      objectName,
      detectedClass: obj.detectedClass,
      subcategory: match.subcategory,
      usabilityState: match.usabilityState,
      containsBatteryLikely: match.containsBatteryLikely,
      confidence: obj.confidence,
      box2d: obj.box2d,
      scanSessionId: session.id,
      batchId,
      imageLabel: session.imageLabel || "Scanned Image",
      imageThumbnailDataUrl: session.imageThumbnailDataUrl || "",
      materialSummary,
      conditionNotes: obj.analysis?.uncertaintyNote || obj.analysis?.specialCollectionNote || undefined,
      detectedAtIso: session.scannedAtIso || new Date().toISOString(),
      detectedAtLabel: session.scannedAtLabel || new Date().toLocaleString(),
      status: "newly_detected",
      userConfirmedRecycled: false,
      guidance,
    });
  }

  return results;
}

/**
 * Merges newly routed E-Waste records into existing history without creating duplicates
 * when reports are reopened or components refresh.
 */
export function mergeEWasteRecords(
  existing: readonly EWasteRecord[],
  incoming: readonly EWasteRecord[]
): { records: EWasteRecord[]; addedCount: number } {
  if (incoming.length === 0) {
    return { records: [...existing], addedCount: 0 };
  }

  const existingKeys = new Set(existing.map((r) => r.dedupeKey));
  const fresh: EWasteRecord[] = [];

  for (const rec of incoming) {
    if (!existingKeys.has(rec.dedupeKey)) {
      existingKeys.add(rec.dedupeKey);
      fresh.push(rec);
    }
  }

  if (fresh.length === 0) {
    return { records: [...existing], addedCount: 0 };
  }

  return {
    records: [...fresh, ...existing],
    addedCount: fresh.length,
  };
}

/**
 * Updates a record's management status with explicit confirmation tracking for
 * recycled/submitted/completed outcomes.
 */
export function updateEWasteRecordStatus(
  records: readonly EWasteRecord[],
  recordId: string,
  nextStatus: EWasteManagementStatus,
  userConfirmed: boolean
): EWasteRecord[] {
  const statusMeta = EWASTE_STATUS_MAP[nextStatus];
  if (!statusMeta) return [...records];
  if (statusMeta.requiresConfirmation && !userConfirmed) {
    // Guardrail: never mark an item as Recycled / Submitted / Completed without explicit user confirmation
    return [...records];
  }

  const nowIso = new Date().toISOString();
  return records.map((rec) =>
    rec.id === recordId
      ? {
          ...rec,
          status: nextStatus,
          statusUpdatedAtIso: nowIso,
          userConfirmedRecycled: statusMeta.isRecycledOutcome && userConfirmed,
        }
      : rec
  );
}

export interface EWasteOverviewStats {
  totalDetected: number;
  recentLast7Days: number;
  awaitingManagement: number;
  recycledOrCompleted: number;
  reuseOrRepair: number;
  bySubcategory: Record<EWasteSubcategoryId, number>;
}

export function computeEWasteStats(
  records: readonly EWasteRecord[],
  nowMs: number = Date.now()
): EWasteOverviewStats {
  const bySubcategory: Record<EWasteSubcategoryId, number> = {
    mobile_devices: 0,
    computers_peripherals: 0,
    audio_equipment: 0,
    electronic_accessories: 0,
    circuit_boards: 0,
    small_appliances: 0,
    other_electronics: 0,
  };

  let recentLast7Days = 0;
  let awaitingManagement = 0;
  let recycledOrCompleted = 0;
  let reuseOrRepair = 0;

  const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;

  for (const rec of records) {
    bySubcategory[rec.subcategory] = (bySubcategory[rec.subcategory] ?? 0) + 1;

    const detectedMs = Date.parse(rec.detectedAtIso);
    if (Number.isFinite(detectedMs) && nowMs - detectedMs <= sevenDaysMs) {
      recentLast7Days += 1;
    }

    const meta = EWASTE_STATUS_MAP[rec.status];
    if (meta?.isRecycledOutcome) {
      recycledOrCompleted += 1;
    } else if (meta?.isAwaitingAction) {
      awaitingManagement += 1;
    } else {
      reuseOrRepair += 1;
    }
  }

  return {
    totalDetected: records.length,
    recentLast7Days,
    awaitingManagement,
    recycledOrCompleted,
    reuseOrRepair,
    bySubcategory,
  };
}

export type EWasteDateFilter = "all" | "today" | "7d" | "30d";
export type EWasteRecyclingFilter = "all" | "not_recycled" | "recycled";

export interface EWasteFilterCriteria {
  query: string;
  subcategory: EWasteSubcategoryId | "all";
  status: EWasteManagementStatus | "all";
  recyclingFilter: EWasteRecyclingFilter;
  dateFilter: EWasteDateFilter;
}

export function filterEWasteRecords(
  records: readonly EWasteRecord[],
  criteria: EWasteFilterCriteria,
  nowMs: number = Date.now()
): EWasteRecord[] {
  const normalizedQuery = criteria.query.trim().toLowerCase();

  return records.filter((rec) => {
    if (criteria.subcategory !== "all" && rec.subcategory !== criteria.subcategory) {
      return false;
    }
    if (criteria.status !== "all" && rec.status !== criteria.status) {
      return false;
    }

    const meta = EWASTE_STATUS_MAP[rec.status];
    if (criteria.recyclingFilter === "recycled" && !meta?.isRecycledOutcome) {
      return false;
    }
    if (criteria.recyclingFilter === "not_recycled" && meta?.isRecycledOutcome) {
      return false;
    }

    if (criteria.dateFilter !== "all") {
      const detectedMs = Date.parse(rec.detectedAtIso);
      if (!Number.isFinite(detectedMs)) return false;
      const ageMs = nowMs - detectedMs;
      if (criteria.dateFilter === "today" && ageMs > 24 * 60 * 60 * 1000) return false;
      if (criteria.dateFilter === "7d" && ageMs > 7 * 24 * 60 * 60 * 1000) return false;
      if (criteria.dateFilter === "30d" && ageMs > 30 * 24 * 60 * 60 * 1000) return false;
    }

    if (normalizedQuery) {
      const subLabel = EWASTE_SUBCATEGORY_MAP[rec.subcategory]?.label ?? "";
      const haystack = `${rec.objectName} ${rec.detectedClass} ${rec.materialSummary} ${rec.imageLabel} ${rec.scanSessionId} ${rec.batchId ?? ""} ${subLabel}`.toLowerCase();
      if (!haystack.includes(normalizedQuery)) {
        return false;
      }
    }

    return true;
  });
}

const VALID_SUBCATEGORIES = new Set<string>(EWASTE_SUBCATEGORIES.map((s) => s.id));
const VALID_STATUSES = new Set<string>(EWASTE_STATUS_LIST.map((s) => s.id));

export function loadEWasteRecords(
  storage: Pick<Storage, "getItem"> | null
): EWasteRecord[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(EWASTE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is EWasteRecord =>
        Boolean(
          item &&
            typeof item === "object" &&
            typeof item.id === "string" &&
            typeof item.dedupeKey === "string" &&
            typeof item.objectName === "string" &&
            typeof item.scanSessionId === "string" &&
            VALID_SUBCATEGORIES.has(item.subcategory) &&
            VALID_STATUSES.has(item.status) &&
            Array.isArray(item.box2d) &&
            item.box2d.length === 4
        )
    );
  } catch {
    return [];
  }
}

export function saveEWasteRecords(
  storage: Pick<Storage, "setItem"> | null,
  records: readonly EWasteRecord[]
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(EWASTE_STORAGE_KEY, JSON.stringify(records));
    return true;
  } catch {
    // Retry without embedded thumbnails if localStorage quota is tight
    try {
      const compact = records.map((r) => ({ ...r, imageThumbnailDataUrl: "" }));
      storage.setItem(EWASTE_STORAGE_KEY, JSON.stringify(compact));
      return true;
    } catch {
      return false;
    }
  }
}
