import type { Language, WasteCategory } from "../types/eco";

export const WASTE_CATEGORIES: readonly WasteCategory[] = [
  "Cardboard",
  "Metal",
  "Plastic",
  "Paper",
  "Organic",
  "Glass",
  "Textile",
  "Other",
] as const;

export type StreamDisposition = "recyclable" | "compostable" | "reusable" | "special";

export interface MaterialGuide {
  id: WasteCategory;
  code: string;
  streamType: StreamDisposition;
  name: string;
  nameBn: string;
  color: string;
  binLabel: string;
  summary: string;
  summaryBn: string;
  description: string;
  acceptedExamples: string[];
  avoidExamples: string[];
  instructions: string[];
  reuseIdea: string;
  resinOrSpec: string;
}

export const MATERIAL_DATABASE: Record<WasteCategory, MaterialGuide> = {
  Cardboard: {
    id: "Cardboard",
    code: "M-01",
    streamType: "recyclable",
    name: "Cardboard",
    nameBn: "কার্ডবোর্ড",
    color: "#F59E0B",
    binLabel: "Dry Paper & Cardboard Stream",
    summary: "Shipping boxes, corrugated cartons, and clean kraft packaging.",
    summaryBn: "শিপিং বক্স, করুগেটেড কার্টন এবং পরিষ্কার প্যাকেজিং।",
    description:
      "Clean, dry corrugated cardboard is one of the highest-recovery dry recyclables when kept free of grease, food oils, and standing moisture.",
    acceptedExamples: [
      "Flattened shipping parcels",
      "Cereal and dry-goods cartons",
      "Kraft paperboard sleeves",
      "Cardboard egg trays (clean)",
    ],
    avoidExamples: [
      "Grease-soaked pizza box bottoms",
      "Wax-coated produce crates",
      "Wet or mouldy cartons",
    ],
    instructions: [
      "Remove plastic packing tape, foam inserts, and shipping labels where practical.",
      "Flatten boxes completely so collection bins and trucks stay efficient.",
      "Keep cardboard dry; wet fibres weaken and often fail paper-mill sorting.",
      "Tear away grease-stained sections (compost or discard those) and recycle clean lids.",
    ],
    reuseIdea: "Reuse sturdy cartons for moving, storage, drawer dividers, or garden sheet mulching.",
    resinOrSpec: "PAP 20 (Corrugated) · PAP 21 (Non-corrugated)",
  },
  Metal: {
    id: "Metal",
    code: "M-02",
    streamType: "recyclable",
    name: "Metal",
    nameBn: "ধাতব বর্জ্য",
    color: "#94A3B8",
    binLabel: "Dry Metal Recycling Stream",
    summary: "Aluminium beverage cans, steel food tins, and clean foil trays.",
    summaryBn: "অ্যালুমিনিয়াম ক্যান, স্টিলের টিন এবং পরিষ্কার ফয়েল।",
    description:
      "Aluminium and steel retain their metallurgical integrity through repeated recycling cycles, making metal separation especially impactful.",
    acceptedExamples: [
      "Empty aluminium soda and sparkling water cans",
      "Rinsed steel soup and bean tins",
      "Clean aluminium baking trays",
      "Metal jar lids (placed loosely or checked locally)",
    ],
    avoidExamples: [
      "Pressurised or partially full aerosol cans",
      "Paint tins with wet chemical residue",
      "Lithium batteries or electronic scrap",
    ],
    instructions: [
      "Empty all liquids and give food tins a quick rinse to prevent odour and contamination.",
      "Place sharp tin lids safely tucked inside the can or wrap edges before handling.",
      "Keep clean aluminium foil balled to at least fist-size so optical sorters detect it.",
      "Keep scrap hardware, wires, or sharp metal separate and confirm local drop-off rules.",
    ],
    reuseIdea: "Clean food tins make durable desk organisers, seed starters, or herb planters.",
    resinOrSpec: "ALU 41 (Aluminium) · FE 40 (Steel)",
  },
  Plastic: {
    id: "Plastic",
    code: "M-03",
    streamType: "recyclable",
    name: "Plastic",
    nameBn: "প্লাস্টিক",
    color: "#38BDF8",
    binLabel: "Dry Plastic Stream (Verify Resin Code)",
    summary: "Bottles, jugs, rigid containers, and marked polymer packaging.",
    summaryBn: "প্লাস্টিকের বোতল, কন্টেইনার এবং চিহ্নিত প্যাকেজিং।",
    description:
      "Plastic recyclability depends heavily on polymer resin type and your local Material Recovery Facility (MRF). Rigid PET (#1) and HDPE (#2) have the widest acceptance.",
    acceptedExamples: [
      "Clear PET (#1) beverage bottles",
      "HDPE (#2) milk jugs and detergent bottles",
      "Clean PP (#5) yoghurt tubs (where locally accepted)",
    ],
    avoidExamples: [
      "Soft multi-layer crisp packets and foil pouches",
      "Styrofoam / expanded polystyrene (#6) in kerbside bins",
      "Tangled plastic films that jam sorting rollers",
    ],
    instructions: [
      "Empty the container completely and rinse out sugary or oily residue.",
      "Look for the numbered resin code (1–7) moulded on the base or side.",
      "Follow local guidance on caps (many facilities prefer caps re-attached to empty bottles).",
      "Keep soft grocery bags and films separate for dedicated store drop-off bins.",
    ],
    reuseIdea: "Sturdy wide-mouth containers work well for dry pantry storage, workshop screws, or watering cans.",
    resinOrSpec: "PET #1 · HDPE #2 · PP #5 (Widest Recovery)",
  },
  Paper: {
    id: "Paper",
    code: "M-04",
    streamType: "recyclable",
    name: "Paper",
    nameBn: "কাগজ",
    color: "#A78BFA",
    binLabel: "Clean Dry Paper Stream",
    summary: "Office sheets, notebooks, newspapers, envelopes, and mail.",
    summaryBn: "অফিস পেপার, খাতা, সংবাদপত্র এবং চিঠির খাম।",
    description:
      "Clean, unlaminated paper fibres can be repulped multiple times. Avoiding liquid, food grease, and plastic coatings keeps the entire bale recyclable.",
    acceptedExamples: [
      "Printer paper and loose-leaf sheets",
      "Newspapers, catalogues, and paperback books",
      "Paper envelopes and kraft bags",
    ],
    avoidExamples: [
      "Thermal cash-register receipts (often BPA/BPS coated)",
      "Used tissues, paper towels, and napkins",
      "Plastic-laminated folders or foil gift wrap",
    ],
    instructions: [
      "Keep paper flat, clean, and strictly dry away from kitchen moisture.",
      "Remove plastic sleeves, spiral metal bindings, and large binder clips.",
      "Keep shredded paper bagged in a paper envelope or verify local shred rules.",
      "Direct soiled paper napkins to organic compost (if unbleached) or residual waste.",
    ],
    reuseIdea: "Use clean one-sided printed sheets as scratchpads, drafting paper, or parcel void fill.",
    resinOrSpec: "PAP 22 (Paper) · Keep Dry & Uncoated",
  },
  Organic: {
    id: "Organic",
    code: "M-05",
    streamType: "compostable",
    name: "Organic",
    nameBn: "জৈব বর্জ্য",
    color: "#84CC16",
    binLabel: "Wet / Compost Stream",
    summary: "Fruit peels, vegetable trimmings, coffee grounds, and garden cuttings.",
    summaryBn: "ফলের খোসা, সবজির উচ্ছিষ্ট, কফি গুঁড়ো এবং বাগানের বর্জ্য।",
    description:
      "Separating biodegradable wet waste at the source prevents methane emissions in landfills and yields nutrient-rich compost for soil restoration.",
    acceptedExamples: [
      "Fruit and vegetable peels and cores",
      "Coffee grounds, loose tea leaves, and crushed eggshells",
      "Dry leaves, grass clippings, and yard trimmings",
    ],
    avoidExamples: [
      "Plastic produce stickers and rubber bands",
      "Plastic-lined tea bags or synthetic wrappers",
      "Cooking oils or pet waste in backyard composters",
    ],
    instructions: [
      "Always remove fruit stickers, twist ties, and plastic packaging before binning.",
      "Drain excess liquid so your wet-waste caddy stays aerated and odour-free.",
      "Balance nitrogen-rich 'greens' (food scraps) with carbon-rich 'browns' (dry leaves or shredded plain cardboard) when home composting.",
      "Check municipal rules before adding meat, dairy, or cooked oils.",
    ],
    reuseIdea: "Turn kitchen peels into home compost or vermicompost for indoor pots and community gardens.",
    resinOrSpec: "Biodegradable Wet Stream · Source-Segregated",
  },
  Glass: {
    id: "Glass",
    code: "M-06",
    streamType: "recyclable",
    name: "Glass",
    nameBn: "কাঁচ",
    color: "#2DD4BF",
    binLabel: "Glass Bottle & Jar Stream",
    summary: "Beverage bottles, sauce jars, and intact packaging glass.",
    summaryBn: "কাঁচের বোতল, জার এবং অক্ষত প্যাকেজিং গ্লাস।",
    description:
      "Container glass can be melted and reformed endlessly without losing purity—provided ceramics, mirrors, and light bulbs are kept out of the stream.",
    acceptedExamples: [
      "Clear, green, and amber beverage bottles",
      "Jam, pickle, and pasta sauce glass jars",
      "Cosmetic glass bottles (emptied)",
    ],
    avoidExamples: [
      "Pyrex, borosilicate cookware, and drinking tumblers",
      "Window panes, mirrors, and ceramic mugs",
      "Light bulbs and fluorescent tubes (special disposal)",
    ],
    instructions: [
      "Empty contents completely and give jars a quick rinse.",
      "Separate metal or plastic lids and check if your municipality sorts glass by colour.",
      "Never place loose broken glass directly in bags—wrap securely in thick cardboard and label clearly per local safety rules.",
      "Keep heat-resistant cookware and ceramics strictly out of glass recycling bins.",
    ],
    reuseIdea: "Intact glass jars are ideal for zero-waste pantry refills, pickling, and spice storage.",
    resinOrSpec: "GL 70 (Clear) · GL 71 (Green) · GL 72 (Brown)",
  },
  Textile: {
    id: "Textile",
    code: "M-07",
    streamType: "reusable",
    name: "Textile",
    nameBn: "বস্ত্র ও কাপড়",
    color: "#F472B6",
    binLabel: "Donation or Textile Take-Back Drop-Off",
    summary: "Wearable garments, clean linens, and worn-out fabric.",
    summaryBn: "ব্যবহারযোগ্য পোশাক, পরিষ্কার চাদর এবং পুরনো কাপড়।",
    description:
      "Textiles should almost never go into regular mixed recycling bins because fabric tangles sorting machinery. Repair, donation, and dedicated textile drop-offs preserve fibre value.",
    acceptedExamples: [
      "Clean, wearable clothing and paired shoes (donation)",
      "Torn cotton sheets and worn towels (textile recycling)",
      "Clean curtains and tote bags",
    ],
    avoidExamples: [
      "Damp, mildewed, or oil-soaked rags",
      "Textiles placed loose inside kerbside paper/plastic bins",
    ],
    instructions: [
      "Sort items into two streams: clean wearable garments for donation vs. damaged fabric for fibre recycling.",
      "Wash and dry items completely—a single damp garment can spoil an entire donation bin.",
      "Tie shoes together in pairs so they stay matched during sorting.",
      "Use authorised charity drop-offs or municipal textile collection banks.",
    ],
    reuseIdea: "Cut worn 100% cotton T-shirts and towels into washable household cleaning cloths.",
    resinOrSpec: "TEX 60 (Cotton) · TEX 61 (Natural) · Fibre Recovery",
  },
  Other: {
    id: "Other",
    code: "M-08",
    streamType: "special",
    name: "Others",
    nameBn: "অন্যান্য বর্জ্য",
    color: "#FB923C",
    binLabel: "Inspect Material / Authorised Special Drop-Off",
    summary: "Multi-layer packaging, e-waste, batteries, ceramics, and mixed items.",
    summaryBn: "ই-বর্জ্য, ব্যাটারি, সিরামিক এবং মিশ্র উপাদান।",
    description:
      "Items outside the seven standard household streams require a quick manual check. Electronics, batteries, medicines, and chemicals must go to authorised collection centres—never regular bins.",
    acceptedExamples: [
      "Composite multi-layer wrappers (residual stream unless take-back exists)",
      "Small electronics & cables (authorised e-waste drop-off)",
      "Household batteries (dedicated battery collection box)",
    ],
    avoidExamples: [
      "Throwing lithium batteries into household bins (fire hazard)",
      "Pouring liquid chemicals, paint, or medicines down drains",
    ],
    instructions: [
      "Inspect whether detachable parts (e.g., a cardboard sleeve around a composite tray) can be separated first.",
      "Never mix batteries, CFL bulbs, paint, or electronics with regular dry or wet waste.",
      "Take e-waste and batteries to an authorised retailer take-back or municipal hazardous waste centre.",
      "When unsure about a non-hazardous mixed item, place it in residual waste rather than contaminating clean recycling.",
    ],
    reuseIdea: "Working electronics, cables, and household hardware can often be repaired or donated to local makerspaces.",
    resinOrSpec: "Mixed / Residual / Authorised Hazardous Drop-Off",
  },
};

export interface SampleWasteItem {
  id: string;
  label: string;
  hintCategory: WasteCategory;
  imageUrl: string;
  thumbnailUrl?: string;
  isMultiObject?: boolean;
}

export const SAMPLE_WASTE_ITEMS: SampleWasteItem[] = [
  {
    id: "multi-scene",
    label: "5-Item Scene",
    hintCategory: "Plastic",
    imageUrl: "/src/assets/images/sample_multi_waste_scene_1795607391926.jpg",
    thumbnailUrl: "/assets/optimized/sample_multi_thumb.webp",
    isMultiObject: true,
  },
  {
    id: "plastic-bottle",
    label: "Clear PET Bottle",
    hintCategory: "Plastic",
    imageUrl: "/src/assets/images/sample_plastic_bottle_1795604093653.jpg",
    thumbnailUrl: "/assets/optimized/sample_plastic_thumb.webp",
  },
  {
    id: "cardboard-box",
    label: "Folded Parcel Box",
    hintCategory: "Cardboard",
    imageUrl: "/src/assets/images/sample_cardboard_box_1795604093120.jpg",
    thumbnailUrl: "/assets/optimized/sample_cardboard_thumb.webp",
  },
  {
    id: "aluminum-can",
    label: "Aluminium Can",
    hintCategory: "Metal",
    imageUrl: "/src/assets/images/sample_aluminum_can_1795604094903.jpg",
    thumbnailUrl: "/assets/optimized/sample_aluminum_thumb.webp",
  },
  {
    id: "organic-scraps",
    label: "Kitchen Scraps",
    hintCategory: "Organic",
    imageUrl: "/src/assets/images/sample_organic_scraps_1795604095985.jpg",
    thumbnailUrl: "/assets/optimized/sample_organic_thumb.webp",
  },
];

export const HERO_EDITORIAL_IMAGE = "/assets/optimized/hero_editorial.webp";

export const HERO_MULTI_OBJECT_IMAGE = "/assets/optimized/hero_multi_preview.webp";

export interface SdgGoal {
  number: string;
  title: string;
  focus: string;
  detail: string;
}

export const UN_SDG_GOALS: SdgGoal[] = [
  {
    number: "SDG 11",
    title: "Sustainable Cities & Communities",
    focus: "Target 11.6 · Municipal Waste Reduction",
    detail:
      "Clean source segregation lowers landfill pressure and reduces the per-capita environmental footprint of urban waste collection.",
  },
  {
    number: "SDG 12",
    title: "Responsible Consumption & Production",
    focus: "Target 12.5 · Prevention, Reduction & Recycling",
    detail:
      "Identifying resin codes, reuse options, and local drop-off centres keeps recoverable materials circulating in the economy.",
  },
  {
    number: "SDG 13",
    title: "Climate Action",
    focus: "Methane & Embodied-Energy Reduction",
    detail:
      "Diverting organic waste from landfills cuts anaerobic methane, while recycling metals and paper saves substantial raw-production energy.",
  },
  {
    number: "SDG 14",
    title: "Life Below Water",
    focus: "Target 14.1 · Preventing Marine Debris",
    detail:
      "Properly capturing plastics and mixed packaging upstream helps keep persistent litter out of storm drains, rivers, and coastal ecosystems.",
  },
];

export interface HowItWorksStep {
  step: string;
  title: string;
  description: string;
  outcome: string;
}

export const HOW_IT_WORKS_STEPS: HowItWorksStep[] = [
  {
    step: "01",
    title: "Capture or upload any waste item",
    description:
      "Snap a photo with your camera, drag and drop an image, or test a sample material in seconds.",
    outcome: "Clear visual input prepared for material inspection.",
  },
  {
    step: "02",
    title: "AI identifies material & confidence",
    description:
      "Vision analysis classifies the item across eight canonical streams, flags uncertainty transparently, and notes contamination risks.",
    outcome: "Ranked category probabilities plus item-specific prep steps.",
  },
  {
    step: "03",
    title: "Sort right & locate real drop-offs",
    description:
      "Follow tailored segregation instructions, earn EcoPoints toward milestones, and locate nearby verified recycling centres on Google Maps.",
    outcome: "Accurate diversion without guesswork.",
  },
];

export interface FaqItem {
  id: string;
  question: string;
  answer: string;
}

export const FAQ_ITEMS: FaqItem[] = [
  {
    id: "accuracy",
    question: "How does EVO handle ambiguous or dirty items?",
    answer:
      "Every scan returns a calibrated confidence score and top-three category breakdown. When confidence falls below 55% or the margin between top candidates is narrow (under 12%), EVO displays a low-confidence alert and asks you to verify the physical material or retake the photo in brighter light.",
  },
  {
    id: "local-rules",
    question: "Does a recyclable classification mean my city accepts the item?",
    answer:
      "Not always. Recycling infrastructure varies by municipality—for example, some cities accept PP (#5) tubs and glass jars kerbside while others require drop-off depots. EVO gives standard preparation guidance and connects you to nearby recycling centres so you can confirm local acceptance.",
  },
  {
    id: "privacy",
    question: "Where is my dashboard history and EcoScore stored?",
    answer:
      "Your scan log, EcoScore, streak, and achievements are stored strictly in your browser's local storage. No account sign-in is required, and clearing your history wipes your local record immediately.",
  },
  {
    id: "hazardous",
    question: "What should I do with batteries, light bulbs, or e-waste?",
    answer:
      "Never mix lithium batteries, electronics, fluorescent lamps, or household chemicals into ordinary dry or wet bins. EVO flags hazardous materials under the 'Other' stream with safety warnings and helps locate authorised e-waste or hazardous drop-off centres near you.",
  },
  {
    id: "points",
    question: "How are EcoPoints and achievements calculated?",
    answer:
      "Each confident classification in a sortable material stream awards +10 EcoPoints, plus a +5 Daily Streak Bonus on your first confident scan each day. Unlocking milestones depends strictly on your real logged scans—no numbers are ever simulated or inflated.",
  },
];

export const TRANSLATIONS: Record<
  Language,
  {
    navHome: string;
    navScanner: string;
    navMaterials: string;
    navSavedScans: string;
    navEWaste: string;
    navDashboard: string;
    navCentres: string;
    navMission: string;
    navCta: string;
    sidebarGroupWorkspace: string;
    sidebarGroupWorkspaceHint: string;
    sidebarGroupRecovery: string;
    sidebarGroupRecoveryHint: string;
    heroKicker: string;
    heroTitle: string;
    heroLede: string;
    heroPrimaryCta: string;
    heroSecondaryCta: string;
    heroStatStreamsLabel: string;
    heroStatStreamsValue: string;
    heroStatPrivacyLabel: string;
    heroStatPrivacyValue: string;
    heroStatMapsLabel: string;
    heroStatMapsValue: string;
    scannerKicker: string;
    scannerTitle: string;
    scannerSubtitle: string;
    uploadTitle: string;
    uploadSubtitle: string;
    analyseButton: string;
    materialsKicker: string;
    materialsTitle: string;
    materialsSubtitle: string;
    materialsSearchPlaceholder: string;
    dashboardKicker: string;
    dashboardTitle: string;
    dashboardSubtitle: string;
    centresKicker: string;
    centresTitle: string;
    centresSubtitle: string;
    missionKicker: string;
    missionTitle: string;
    missionSubtitle: string;
  }
> = {
  en: {
    navHome: "Home / Overview",
    navScanner: "AI Scanner",
    navMaterials: "Materials",
    navSavedScans: "Saved Scans",
    navEWaste: "E-Waste",
    navDashboard: "Dashboard",
    navCentres: "Centres",
    navMission: "Missions",
    navCta: "Scan Waste",
    sidebarGroupWorkspace: "Workspace",
    sidebarGroupWorkspaceHint: "Core sorting tools",
    sidebarGroupRecovery: "Impact & Network",
    sidebarGroupRecoveryHint: "Analytics & drop-offs",
    heroKicker: "Multi-Object AI Vision · 8 Material Streams",
    heroTitle: "Smarter Waste Management. A Greener Tomorrow.",
    heroLede:
      "Discover a smarter way to identify, understand and manage waste with AI-powered multi-object detection.",
    heroPrimaryCta: "Start Scanning",
    heroSecondaryCta: "Explore Materials",
    heroStatStreamsLabel: "Multi-Object AI",
    heroStatStreamsValue: "Multi-Item Scene",
    heroStatPrivacyLabel: "Material Streams",
    heroStatPrivacyValue: "8 Categories",
    heroStatMapsLabel: "Drop-Off Finder",
    heroStatMapsValue: "Maps Verified",
    scannerKicker: "Multi-Object AI Vision Pipeline",
    scannerTitle: "Multi-Object Waste Scanner",
    scannerSubtitle:
      "Upload a photo, capture live with your camera, or test a studio scene to run local ONNX segmentation, Sobel edge mapping, and Gemini spatial detection.",
    uploadTitle: "Drop a single or multi-object waste photo",
    uploadSubtitle: "or browse your device · JPG, PNG, WEBP up to 10 MB",
    analyseButton: "Analyse Waste",
    materialsKicker: "Material Taxonomy & Preparation",
    materialsTitle: "Eight materials. Clear segregation.",
    materialsSubtitle:
      "Search or filter streams to inspect accepted items, contamination pitfalls, step-by-step preparation, and reuse ideas.",
    materialsSearchPlaceholder: "Search items, resins, or keywords (e.g. PET, pizza box, battery)...",
    dashboardKicker: "Impact & Analytics",
    dashboardTitle: "Your Sustainability Record",
    dashboardSubtitle:
      "Every chart, counter, and badge reflects your genuine local classification history—nothing fabricated.",
    centresKicker: "Local Recovery Network",
    centresTitle: "Nearby Recycling Centres",
    centresSubtitle:
      "Search verified recycling facilities, composting drop-offs, and authorised collection points matched to your detected waste streams.",
    missionKicker: "Purpose & Architecture",
    missionTitle: "Built for practical circular impact",
    missionSubtitle:
      "Source segregation is the highest-leverage recycling upgrade available—turning everyday choices into cleaner material streams.",
  },
  bn: {
    navHome: "হোম / ওভারভিউ",
    navScanner: "এআই স্ক্যানার",
    navMaterials: "উপাদান",
    navSavedScans: "সংরক্ষিত স্ক্যান",
    navEWaste: "ই-বর্জ্য",
    navDashboard: "ড্যাশবোর্ড",
    navCentres: "রিসাইক্লিং কেন্দ্র",
    navMission: "মিশন",
    navCta: "বর্জ্য স্ক্যান করুন",
    sidebarGroupWorkspace: "ওয়ার্কস্পেস",
    sidebarGroupWorkspaceHint: "মূল স্ক্যানিং টুলস",
    sidebarGroupRecovery: "প্রভাব ও নেটওয়ার্ক",
    sidebarGroupRecoveryHint: "বিশ্লেষণ ও কেন্দ্র",
    heroKicker: "মাল্টি-অবজেক্ট এআই ভিশন · ৮টি উপাদান শ্রেণি",
    heroTitle: "স্মার্ট বর্জ্য ব্যবস্থাপনা। সবুজ ও নির্মল আগামী।",
    heroLede:
      "এআই-চালিত মাল্টি-অবজেক্ট শনাক্তকরণের মাধ্যমে একটি ছবিতেই একাধিক বর্জ্য চিনুন, বুঝুন এবং সঠিকভাবে ব্যবস্থাপনা করুন।",
    heroPrimaryCta: "স্ক্যান শুরু করুন",
    heroSecondaryCta: "উপাদান দেখুন",
    heroStatStreamsLabel: "মাল্টি-অবজেক্ট এআই",
    heroStatStreamsValue: "এক ছবিতে বহু বস্তু",
    heroStatPrivacyLabel: "উপাদান শ্রেণি",
    heroStatPrivacyValue: "৮টি শ্রেণি",
    heroStatMapsLabel: "রিসাইক্লিং ম্যাপ",
    heroStatMapsValue: "ম্যাপ যাচাইকৃত",
    scannerKicker: "মাল্টি-অবজেক্ট এআই ভিশন",
    scannerTitle: "মাল্টি-অবজেক্ট বর্জ্য স্ক্যানার",
    scannerSubtitle:
      "ছবি আপলোড করুন, ক্যামেরা ব্যবহার করুন অথবা নমুনা দৃশ্য বেছে নিয়ে অন-ডিভাইস সেগমেন্টেশন, এজ ম্যাপ ও এআই বিশ্লেষণ দেখুন।",
    uploadTitle: "বর্জ্যের ছবি এখানে ড্রপ করুন",
    uploadSubtitle: "অথবা ডিভাইস থেকে বেছে নিন · JPG, PNG, WEBP (সর্বোচ্চ ১০ এমবি)",
    analyseButton: "বর্জ্য বিশ্লেষণ করুন",
    materialsKicker: "উপাদান নির্দেশিকা",
    materialsTitle: "আটটি উপাদান। সঠিক পৃথকীকরণ।",
    materialsSubtitle:
      "বিস্তারিত নির্দেশিকা, গ্রহণযোগ্য বস্তু এবং পুনর্ব্যবহারের ধারণা দেখতে অনুসন্ধান করুন বা যেকোনো শ্রেণি বেছে নিন।",
    materialsSearchPlaceholder: "বস্তু বা উপাদান খুঁজুন (যেমন: বোতল, কাগজ, ব্যাটারি)...",
    dashboardKicker: "অগ্রগতি ও বিশ্লেষণ",
    dashboardTitle: "আপনার টেকসই অগ্রগতি",
    dashboardSubtitle:
      "প্রতিটি চার্ট, সংখ্যা ও অর্জন আপনার প্রকৃত স্ক্যান ইতিহাস থেকে তৈরি।",
    centresKicker: "নিকটস্থ সংগ্রহ কেন্দ্র",
    centresTitle: "কাছের রিসাইক্লিং কেন্দ্র",
    centresSubtitle:
      "শনাক্তকৃত বর্জ্যের ধরন অনুযায়ী আপনার এলাকার রিসাইক্লিং ও সংগ্রহ কেন্দ্র খুঁজুন।",
    missionKicker: "লক্ষ্য ও কর্মপদ্ধতি",
    missionTitle: "পরিচ্ছন্ন ভবিষ্যতের পথে বাস্তব পদক্ষেপ",
    missionSubtitle:
      "উৎস থেকেই সঠিক বর্জ্য পৃথকীকরণ রিসাইক্লিং সফল করার সবচেয়ে কার্যকর উপায়।",
  },
};
