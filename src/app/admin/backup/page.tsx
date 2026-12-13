// src/app/admin/backup/page.tsx
"use client";

import { isoToday, isoDate } from "@/lib/date";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { prepareUpload } from "@/lib/image-compress";
import { getAuth, getAuthHeaders, getUploadHeaders, hasChannelAccess } from "@/lib/auth";
import { BRANCHES, type BranchCode, type City } from "@/lib/branches";
import { MANILA_STANDARDS, type StandardSpec } from "@/lib/backup-standards";
import {
  BADGE_INFO,
  BADGE_WARNING,
  GLASS_CARD,
  INPUT_CLASS,
  PRIMARY_BUTTON,
  SECONDARY_BUTTON,
  SELECT_CLASS,
  SMALL_BUTTON,
  T_CAPTION,
  T_CARD_TITLE,
  T_LABEL,
  T_PAGE_TITLE,
  TABLE_CELL,
  TABLE_ROW,
} from "@/lib/ui-tokens";
import SelectDark from "@/components/SelectDark";

// ─── Fixed Template Definition ───────────────────────────────────────────────

type TemplateItem = {
  key: string;
  /** Stored on the report and joined to backup_par_levels by exact match.
      Never change one without the other, or the par check stops silently. */
  label: string;
  /** What the staff see. The base rolls are known on the floor by the product,
      not the number, so five submissions typed "Crunchy Salmon Base Roll" into
      Extra Items while Base Roll 8 sat filled in on the same report. */
  display?: string;
  unit: string;
  section: string;
  item_type: "ingredient" | "menu_item";
  item_category: string;
};

type TemplateSection = {
  id: string;
  label: string;
  items: TemplateItem[];
};

const DUBAI_TEMPLATE_SECTIONS: TemplateSection[] = [
  {
    id: "supplies",
    label: "Condiments & Supplies",
    items: [
      { key: "ginger",     label: "Ginger",     unit: "pcs", section: "supplies", item_type: "ingredient", item_category: "Vegetables" },
      { key: "wasabi",     label: "Wasabi",     unit: "pcs", section: "supplies", item_type: "ingredient", item_category: "Seasonings" },
      { key: "soy_sauce",  label: "Soy Sauce",  unit: "pcs", section: "supplies", item_type: "ingredient", item_category: "Seasonings" },
      { key: "sweet_sauce",label: "Sweet Sauce",unit: "pcs", section: "supplies", item_type: "menu_item",  item_category: "Original Sushi Sauce" },
      { key: "miso_soup",  label: "Miso Soup",  unit: "pcs", section: "supplies", item_type: "menu_item",  item_category: "Hot Menu Cost" },
      { key: "ice_pack",   label: "Ice Pack",   unit: "pcs", section: "supplies", item_type: "ingredient", item_category: "Packaging" },
    ],
  },
  {
    id: "packaging",
    label: "Packaging",
    items: [
      { key: "box_12",      label: "NEW BOX 12",    unit: "pcs", section: "packaging", item_type: "ingredient", item_category: "Packaging" },
      { key: "box_16",      label: "NEW BOX 16",    unit: "pcs", section: "packaging", item_type: "ingredient", item_category: "Packaging" },
      { key: "box_24",      label: "NEW BOX 24",    unit: "pcs", section: "packaging", item_type: "ingredient", item_category: "Packaging" },
      { key: "roll_box_1",  label: "1-Roll Box",    unit: "pcs", section: "packaging", item_type: "ingredient", item_category: "Packaging" },
      { key: "roll_box_2",  label: "2-Roll Box",    unit: "pcs", section: "packaging", item_type: "ingredient", item_category: "Packaging" },
      { key: "temaki_box",  label: "Temaki Box",    unit: "pcs", section: "packaging", item_type: "menu_item",  item_category: "Packaging" },
      { key: "momo_box",    label: "Momo Box",      unit: "pcs", section: "packaging", item_type: "ingredient", item_category: "Packaging" },
      { key: "cutlery_1",   label: "Cutlery Set 1", unit: "set", section: "packaging", item_type: "ingredient", item_category: "Packaging" },
      { key: "cutlery_2",   label: "Cutlery Set 2", unit: "set", section: "packaging", item_type: "ingredient", item_category: "Packaging" },
      { key: "cutlery_4",   label: "Cutlery Set 4", unit: "set", section: "packaging", item_type: "ingredient", item_category: "Packaging" },
      { key: "chopsticks",  label: "Chopsticks",    unit: "pcs", section: "packaging", item_type: "ingredient", item_category: "Packaging" },
    ],
  },
  {
    id: "prep",
    label: "Prepared Ingredients",
    items: [
      { key: "cucumber",         label: "Cucumber",                  unit: "kg",        section: "prep", item_type: "ingredient", item_category: "Vegetables" },
      { key: "shredded_leeks",   label: "Shredded Leeks",            unit: "container", section: "prep", item_type: "menu_item",  item_category: "Processed Ingredients" },
      // Grams, not containers. Paranaque entered this three times in two days
      // as "GARLIC CHIVES / CHINESE CHIVES — 50 g" under Extra Items rather
      // than use a field asking for containers, and the kitchen does not
      // measure chives that way. The unit follows the scale people use.
      { key: "chives",           label: "Chives",                    unit: "g", section: "prep", item_type: "ingredient", item_category: "Vegetables" },
      { key: "chilli",           label: "Chilli (Red & Green)",      unit: "container", section: "prep", item_type: "ingredient", item_category: "Vegetables" },
      { key: "cream_cheese",     label: "Cream Cheese (Piping Bag)", unit: "bag",       section: "prep", item_type: "ingredient", item_category: "Seasonings" },
      { key: "crabstick_packs",  label: "Crab Stick Packs",          unit: "pkt",       section: "prep", item_type: "ingredient", item_category: "Processed Meat / Eggs" },
      { key: "crabstick_top",    label: "Topping Crab Sticks",       unit: "container", section: "prep", item_type: "ingredient", item_category: "Processed Meat / Eggs" },
      { key: "dumplings",        label: "Chicken Dumplings",         unit: "tray",      section: "prep", item_type: "menu_item",  item_category: "CK Processed" },
      { key: "teriyaki_chicken", label: "Teriyaki Chicken",          unit: "kg",        section: "prep", item_type: "menu_item",  item_category: "Processed Ingredients Cost" },
      { key: "beef_marinated",   label: "Beef Marinated",            unit: "pcs",       section: "prep", item_type: "menu_item",  item_category: "Processed Ingredients" },
      { key: "fried_chicken",    label: "Fried Chicken",             unit: "kg",        section: "prep", item_type: "menu_item",  item_category: "CK Processed" },
      { key: "stretched_shrimp", label: "Stretched Shrimp",          unit: "tray",      section: "prep", item_type: "ingredient", item_category: "Fresh Fish" },
      { key: "shrimp_tempura",   label: "Shrimp Tempura",            unit: "pcs",       section: "prep", item_type: "menu_item",  item_category: "Processed Ingredients" },
      { key: "avocado_tempura",  label: "Avocado Tempura",           unit: "rolls",     section: "prep", item_type: "menu_item",  item_category: "Processed Ingredients" },
      { key: "shiitake_tempura", label: "Shiitake Tempura",          unit: "rolls",     section: "prep", item_type: "menu_item",  item_category: "Processed Ingredients" },
      { key: "french_fries",     label: "French Fries",              unit: "pcs",       section: "prep", item_type: "ingredient", item_category: "Vegetables" },
    ],
  },
  {
    id: "toppings",
    label: "Toppings & Flakes",
    items: [
      { key: "chips_oman",  label: "Chips Oman",              unit: "container", section: "toppings", item_type: "ingredient", item_category: "Dry Goods / Other" },
      { key: "tf_white",    label: "Tempura Flakes (White)",  unit: "container", section: "toppings", item_type: "menu_item",  item_category: "CK Processed" },
      { key: "tf_orange",   label: "Tempura Flakes (Orange)", unit: "container", section: "toppings", item_type: "menu_item",  item_category: "CK Processed" },
      { key: "tf_yellow",   label: "Tempura Flakes (Yellow)", unit: "container", section: "toppings", item_type: "menu_item",  item_category: "Processed Products" },
      { key: "tf_green",    label: "Tempura Flakes (Green)",  unit: "container", section: "toppings", item_type: "menu_item",  item_category: "Processed Products" },
    ],
  },
  {
    id: "rolls",
    label: "Sushi Rolls (Backup Ready)",
    items: [
      { key: "california",        label: "California Roll",       unit: "pcs", section: "rolls", item_type: "menu_item", item_category: "Signature Roll" },
      { key: "philadelphia",      label: "Philadelphia Roll",     unit: "pcs", section: "rolls", item_type: "menu_item", item_category: "Signature Roll" },
      { key: "spicy_tuna",        label: "Spicy Tuna Roll",       unit: "pcs", section: "rolls", item_type: "menu_item", item_category: "Signature Roll" },
      { key: "shrimp_tempura_r",  label: "Shrimp Tempura Roll",   unit: "pcs", section: "rolls", item_type: "menu_item", item_category: "Signature Roll" },
      { key: "salmon_blossom",    label: "Salmon Blossom",        unit: "pcs", section: "rolls", item_type: "menu_item", item_category: "Signature Roll" },
      { key: "tropical_salmon",   label: "Tropical Salmon",       unit: "pcs", section: "rolls", item_type: "menu_item", item_category: "Signature Roll" },
      { key: "tropical_mango",    label: "Tropical Mango",        unit: "pcs", section: "rolls", item_type: "menu_item", item_category: "Signature Roll" },
      { key: "salmon_special",    label: "Salmon Special",        unit: "pcs", section: "rolls", item_type: "menu_item", item_category: "Signature Roll" },
      { key: "seared_salmon",     label: "Seared Salmon",         unit: "pcs", section: "rolls", item_type: "menu_item", item_category: "Signature Roll" },
      { key: "seared_tuna",       label: "Seared Tuna",           unit: "pcs", section: "rolls", item_type: "menu_item", item_category: "Signature Roll" },
      { key: "dynamite",          label: "Dynamite Shrimp Roll",  unit: "pcs", section: "rolls", item_type: "menu_item", item_category: "Sushi Rolls" },
      { key: "crab_rock",         label: "Crab Rock Roll",        unit: "pcs", section: "rolls", item_type: "menu_item", item_category: "Signature Roll" },
      { key: "dragon",            label: "Dragon Roll",           unit: "pcs", section: "rolls", item_type: "menu_item", item_category: "Signature Roll" },
      { key: "chicken_cutlet_r",  label: "Chicken Cutlet Roll",   unit: "pcs", section: "rolls", item_type: "menu_item", item_category: "Signature Roll" },
      { key: "teriyaki_r",        label: "Teriyaki Chicken Roll", unit: "pcs", section: "rolls", item_type: "menu_item", item_category: "Signature Roll" },
      { key: "salmon_hosomaki",   label: "Salmon Hosomaki",       unit: "pcs", section: "rolls", item_type: "menu_item", item_category: "Nigiri & Sashimi" },
      { key: "cucumber_hosomaki", label: "Cucumber Hosomaki",     unit: "pcs", section: "rolls", item_type: "menu_item", item_category: "Nigiri & Sashimi" },
      { key: "tuna_hosomaki",     label: "Tuna Hosomaki",         unit: "pcs", section: "rolls", item_type: "menu_item", item_category: "Nigiri & Sashimi" },
    ],
  },
];

const MANILA_TEMPLATE_SECTIONS: TemplateSection[] = [
  {
    id: "supplies",
    label: "Condiments & Supplies",
    items: [
      { key: "m_soy_sauce",       label: "Soy Sauce",                  unit: "pcs", section: "supplies", item_type: "ingredient", item_category: "Seasonings" },
      { key: "m_wasabi",          label: "Wasabi",                     unit: "pcs", section: "supplies", item_type: "ingredient", item_category: "Seasonings" },
      { key: "m_ginger",          label: "Ginger",                     unit: "pcs", section: "supplies", item_type: "ingredient", item_category: "Vegetables" },
      { key: "m_swg_set",         label: "Soy Sauce, Wasabi, Ginger Set", unit: "set", section: "supplies", item_type: "ingredient", item_category: "Seasonings" },
      { key: "m_miso_soup",       label: "Miso Soup",                  unit: "pcs", section: "supplies", item_type: "menu_item",  item_category: "Hot Menu Cost" },
      { key: "m_sweet_sauce",     label: "Sweet Sauce",                unit: "pcs", section: "supplies", item_type: "menu_item",  item_category: "Original Sushi Sauce" },
      { key: "m_dumpling_sauce",  label: "Dumpling Sauce",             unit: "pcs", section: "supplies", item_type: "ingredient", item_category: "Seasonings" },
    ],
  },
  {
    id: "packaging",
    label: "Packaging",
    items: [
      { key: "m_ice_pack",  label: "Ice Pack",  unit: "pcs", section: "packaging", item_type: "ingredient", item_category: "Packaging" },
      { key: "m_box_12",    label: "Box12 Set", unit: "pcs", section: "packaging", item_type: "ingredient", item_category: "Packaging" },
      { key: "m_box_16",    label: "Box16 Set", unit: "pcs", section: "packaging", item_type: "ingredient", item_category: "Packaging" },
      { key: "m_box_24",    label: "Box24 Set", unit: "pcs", section: "packaging", item_type: "ingredient", item_category: "Packaging" },
    ],
  },
  {
    id: "prep",
    label: "Prepared Ingredients",
    items: [
      { key: "m_quezo_cheese",   label: "Quezo Cheese Cut",        unit: "kg",        section: "prep", item_type: "ingredient", item_category: "Seasonings" },
      // Weighed in kilos until 2026-09-07. The kitchen judges these by how full
      // the container is, so the form now asks what the kitchen can actually
      // see. Readings before that date are in kg and are not comparable.
      { key: "m_crabstick_cut",  label: "Crabstick Cut",           unit: "container", section: "prep", item_type: "ingredient", item_category: "Processed Meat / Eggs" },
      { key: "m_cucumber_cut",   label: "Cucumber Cut",            unit: "container", section: "prep", item_type: "ingredient", item_category: "Vegetables" },
      { key: "m_seasoned_upo",   label: "Seasoned Upo",            unit: "container", section: "prep", item_type: "ingredient", item_category: "Vegetables" },
      { key: "m_crabstick_mayo", label: "Crabstick Mayo",          unit: "container", section: "prep", item_type: "ingredient", item_category: "Processed Ingredients" },
      { key: "m_spicy_tuna_chunk",label: "Spicy Tuna Chunk",       unit: "container", section: "prep", item_type: "ingredient", item_category: "Processed Ingredients" },
      { key: "m_mango_base",     label: "Mango Cut (For Base Roll)",unit: "container", section: "prep", item_type: "ingredient", item_category: "Vegetables" },
      { key: "m_pickled_papaya", label: "Pickled Papaya",          unit: "container", section: "prep", item_type: "ingredient", item_category: "Processed Ingredients" },
      { key: "m_salmon_skin_mix",label: "Salmon Skin Mix",         unit: "container", section: "prep", item_type: "ingredient", item_category: "Processed Ingredients" },
      // Chives was added because Paranaque kept typing it into Extra Items.
      // The kitchen has since stopped using it (Manila, 2026-09-07), so the
      // field is gone. The seven reports already filed keep their values; the
      // par rows are deactivated rather than deleted.
    ],
  },
  {
    id: "backup",
    label: "Backup (Working Fridge)",
    // The designated backup in the working fridge is not enough for these three
    // during service, so a second lot is kept in another bowl or strainer. They
    // are the three that take longest to prepare from scratch, which is why
    // running out of them shows up in prep time rather than anywhere else.
    // Counted as fill of the vessel they are kept in, like every other Manila
    // prep item -- nobody weighs a strainer.
    items: [
      { key: "m_bk_cucumber_cut",      label: "Cucumber Cut (Backup)",      unit: "large strainer", section: "backup", item_type: "ingredient", item_category: "Vegetables" },
      { key: "m_bk_shredded_crabstick",label: "Shredded Crabstick (Backup)",unit: "container",      section: "backup", item_type: "ingredient", item_category: "Processed Meat / Eggs" },
      { key: "m_bk_fried_salmon_skin", label: "Fried Salmon Skin (Backup)", unit: "container",      section: "backup", item_type: "ingredient", item_category: "Processed Ingredients" },
    ],
  },
  {
    id: "toppings",
    label: "Toppings & Flakes",
    items: [
      { key: "m_spring_onion_top",   label: "Spring Onion",                unit: "container", section: "toppings", item_type: "ingredient", item_category: "Vegetables" },
      { key: "m_crabmayo_top",       label: "Crabstick Mayo for Topping",  unit: "container", section: "toppings", item_type: "ingredient", item_category: "Processed Ingredients" },
      { key: "m_salmon_skin_top",    label: "Salmon Skin Mix for Topping", unit: "container", section: "toppings", item_type: "ingredient", item_category: "Processed Ingredients" },
      { key: "m_cheese_dice",        label: "Cheese Dice Cut",             unit: "container", section: "toppings", item_type: "ingredient", item_category: "Seasonings" },
      { key: "m_mango_cube",         label: "Mango Cube",                  unit: "container", section: "toppings", item_type: "ingredient", item_category: "Vegetables" },
      { key: "m_spicy_tuna_mix",     label: "Spicy Tuna Mix",              unit: "container", section: "toppings", item_type: "ingredient", item_category: "Processed Ingredients" },
      { key: "m_red_chili",          label: "Red Chili Cut",               unit: "container", section: "toppings", item_type: "ingredient", item_category: "Vegetables" },
      { key: "m_mint_leaves",        label: "Mint Leaves",                 unit: "container", section: "toppings", item_type: "ingredient", item_category: "Vegetables" },
      { key: "m_onion_leeks",        label: "Onion Leeks",                 unit: "container", section: "toppings", item_type: "ingredient", item_category: "Vegetables" },
      { key: "m_tf_white",           label: "Tempura Flakes White",        unit: "container", section: "toppings", item_type: "menu_item",  item_category: "CK Processed" },
      { key: "m_tf_orange",          label: "Tempura Flakes Orange",       unit: "container", section: "toppings", item_type: "menu_item",  item_category: "CK Processed" },
      { key: "m_tf_red",             label: "Tempura Flakes Red",          unit: "container", section: "toppings", item_type: "menu_item",  item_category: "CK Processed" },
      { key: "m_tf_yellow",          label: "Tempura Flakes Yellow",       unit: "container", section: "toppings", item_type: "menu_item",  item_category: "Processed Products" },
      { key: "m_tf_pink",            label: "Tempura Flakes Pink",         unit: "container", section: "toppings", item_type: "menu_item",  item_category: "Processed Products" },
      { key: "m_fried_dumplings",    label: "Fried Dumplings",             unit: "container", section: "toppings", item_type: "menu_item",  item_category: "CK Processed" },
      { key: "m_shichimi",           label: "Shichimi Powder",             unit: "container", section: "toppings", item_type: "ingredient", item_category: "Seasonings" },
      { key: "m_all_sauces",         label: "All Sauces",                  unit: "container", section: "toppings", item_type: "ingredient", item_category: "Seasonings" },
    ],
  },
  {
    id: "hot_section",
    label: "Hot Section",
    items: [
      { key: "m_spring_onion_hot",   label: "Spring Onion",               unit: "container", section: "hot_section", item_type: "ingredient", item_category: "Vegetables" },
      { key: "m_seasoned_egg",       label: "Seasoned Egg",               unit: "pcs",       section: "hot_section", item_type: "ingredient", item_category: "Processed Meat / Eggs" },
      { key: "m_kikurage",           label: "Kikurage",                   unit: "container", section: "hot_section", item_type: "ingredient", item_category: "Dry Goods / Other" },
      { key: "m_fried_camote",       label: "Fried Camote",               unit: "container", section: "hot_section", item_type: "ingredient", item_category: "Vegetables" },
      { key: "m_fried_garlic",       label: "Fried Garlic",               unit: "container", section: "hot_section", item_type: "ingredient", item_category: "Vegetables" },
      { key: "m_boiled_cabbage",     label: "Boiled Cabbage",             unit: "container", section: "hot_section", item_type: "ingredient", item_category: "Vegetables" },
      { key: "m_boiled_beansprout",  label: "Boiled Beansprout",          unit: "container", section: "hot_section", item_type: "ingredient", item_category: "Vegetables" },
      { key: "m_boiled_carrot",      label: "Boiled Carrot",              unit: "container", section: "hot_section", item_type: "ingredient", item_category: "Vegetables" },
      { key: "m_sliced_onion",       label: "Sliced Onion",               unit: "container", section: "hot_section", item_type: "ingredient", item_category: "Vegetables" },
      { key: "m_bok_choy",           label: "Bok Choy",                   unit: "container", section: "hot_section", item_type: "ingredient", item_category: "Vegetables" },
      { key: "m_bamboo_shoot",       label: "Bamboo Shoot",               unit: "container", section: "hot_section", item_type: "ingredient", item_category: "Dry Goods / Other" },
      { key: "m_sweet_corn",         label: "Sweet Corn",                 unit: "container", section: "hot_section", item_type: "ingredient", item_category: "Vegetables" },
      { key: "m_kurodama",           label: "Kurodama (Black Mince)",     unit: "container", section: "hot_section", item_type: "ingredient", item_category: "Processed Ingredients" },
      { key: "m_akadama",            label: "Akadama (Red Mince)",        unit: "container", section: "hot_section", item_type: "ingredient", item_category: "Processed Ingredients" },
      { key: "m_shredded_cabbage",   label: "Shredded Cabbage for Bento", unit: "container", section: "hot_section", item_type: "ingredient", item_category: "Vegetables" },
      { key: "m_chopped_leeks",      label: "Chopped Leeks",              unit: "container", section: "hot_section", item_type: "ingredient", item_category: "Vegetables" },
      { key: "m_baguio_beans",       label: "Baguio Beans",               unit: "container", section: "hot_section", item_type: "ingredient", item_category: "Vegetables" },
      { key: "m_benishoga",          label: "Benishoga (Red Ginger)",     unit: "container", section: "hot_section", item_type: "ingredient", item_category: "Seasonings" },
      { key: "m_wakame",             label: "Wakame",                     unit: "container", section: "hot_section", item_type: "ingredient", item_category: "Dry Goods / Other" },
    ],
  },
  {
    id: "base_roll",
    label: "Base Roll",
    items: [
      { key: "m_br1", label: "Base Roll 1 (California Base Roll)", display: "California Base Roll (Base Roll 1)",             unit: "pcs", section: "base_roll", item_type: "menu_item", item_category: "Base Roll" },
      { key: "m_br2", label: "Base Roll 2 (Cucumber Crabstick Mayo Roll)", display: "Cucumber Crabstick Mayo Roll (Base Roll 2)",     unit: "pcs", section: "base_roll", item_type: "menu_item", item_category: "Base Roll" },
      { key: "m_br3", label: "Base Roll 3 (Spicy Tuna & Quezo Base Roll)", display: "Spicy Tuna & Quezo Base Roll (Base Roll 3)",     unit: "pcs", section: "base_roll", item_type: "menu_item", item_category: "Base Roll" },
      { key: "m_br4", label: "Base Roll 4 (Cucumber Crabstick & Mango Base Roll)", display: "Cucumber Crabstick & Mango Base Roll (Base Roll 4)", unit: "pcs", section: "base_roll", item_type: "menu_item", item_category: "Base Roll" },
      // Base Roll 5 and 8 are both called "Crunchy Salmon Base Roll" and are
      // different products (BR5: crabstick, pickled papaya, seasoned upo.
      // BR8: crabstick mayo, avocado, salmon skin mix -- confirmed by Manila BO
      // 2026-09-03). Two identical names in one dropdown is how the wrong one
      // gets picked, so each display carries the ingredient that separates them.
      // BR5 was missing from this list entirely, which is why Taft had been
      // entering it under Extra Items.
      { key: "m_br5", label: "Base Roll 5 (Crunchy Salmon Base Roll)", display: "Crunchy Salmon Base Roll — Papaya & Upo (Base Roll 5)", unit: "pcs", section: "base_roll", item_type: "menu_item", item_category: "Base Roll" },
      { key: "m_br6", label: "Base Roll 6 (Shrimp Tempura Base Roll)", display: "Shrimp Tempura Base Roll (Base Roll 6)",         unit: "pcs", section: "base_roll", item_type: "menu_item", item_category: "Base Roll" },
      { key: "m_br7", label: "Base Roll 7 (Crunchy Fish Base Roll)", display: "Crunchy Fish Base Roll (Base Roll 7)",           unit: "pcs", section: "base_roll", item_type: "menu_item", item_category: "Base Roll" },
      { key: "m_br8", label: "Base Roll 8 (Crunchy Salmon Base Roll)", display: "Crunchy Salmon Base Roll — Avocado & Salmon Skin (Base Roll 8)", unit: "pcs", section: "base_roll", item_type: "menu_item", item_category: "Base Roll" },
      // Rolls 9, 10 and 11 make up the Salmon Lover Base. Listing them
      // separately is what stops them arriving as Extra Items.
      { key: "m_br9", label: "Base Roll 9", display: "Mango & Lettuce Base Roll (Base Roll 9)",                  unit: "pcs", section: "base_roll", item_type: "menu_item", item_category: "Base Roll" },
      { key: "m_br10", label: "Base Roll 10 (Mango & Cheese Base Roll)", display: "Mango & Cheese Base Roll (Base Roll 10)",     unit: "pcs", section: "base_roll", item_type: "menu_item", item_category: "Base Roll" },
      { key: "m_br11", label: "Base Roll 11 (Salmon & Tempura Base Roll)", display: "Salmon & Tempura Base Roll (Base Roll 11)", unit: "pcs", section: "base_roll", item_type: "menu_item", item_category: "Base Roll" },
    ],
  },
];

// ─── Unit Options ────────────────────────────────────────────────────────────

const UNIT_OPTIONS = ["kg", "g", "pcs", "box", "bag"] as const;

function unitOptionsFor(defaultUnit: string): string[] {
  const base = [...UNIT_OPTIONS] as string[];
  return base.includes(defaultUnit) ? base : [defaultUnit, ...base];
}

// ─── Types ───────────────────────────────────────────────────────────────────

type TemplateQty = Record<string, string>; // key → qty string
type TemplateUnits = Record<string, string>; // key → unit override

interface FreeLineItem {
  _key: string;
  item_type: "menu_item" | "ingredient";
  item_id: number | null;
  item_name_snapshot: string;
  item_category: string;
  quantity: string;
  unit: string;
  notes: string;
}

interface SearchItem {
  id: number;
  item_type: "menu_item" | "ingredient";
  category: string;
  name: string;
  default_unit: string;
}

interface SalmonYield {
  id: number;
  whole_weight_g: number;
  main_portion_g: number;
  scrap_g: number;
  skin_g: number;
  /** The form since 2026-12-13; null on the records before. */
  belly_g?: number | null;
  disposal_g?: number | null;
  /** Which box each photo in photo_urls is of; "" or missing before 2026-12-13. */
  photo_labels?: string[];
  waste_g: number;
  waste_pct: number;
  photo_url: string;
  photo_urls: string[];
  ai_score: number | null;
  ai_score_note: string;
}

interface BackupReport {
  id: number;
  city: string;
  branch_code: string;
  report_date: string;
  reported_by: string;
  shift: string;
  notes: string;
  status: string;
  created_at: string;
  lines: BackupReportLine[];
  salmon_yield?: SalmonYield | null;
}

interface BackupReportLine {
  id: number;
  section: string;
  item_type: string;
  item_name_snapshot: string;
  item_category: string;
  quantity: number;
  unit: string;
  notes: string;
}

const SHIFT_OPTIONS = ["closing", "morning", "midday", "all_day"] as const;
type Shift = (typeof SHIFT_OPTIONS)[number];
const SHIFT_LABELS: Record<Shift, string> = {
  closing: "Closing",
  morning: "Morning",
  midday:  "Midday",
  all_day: "All Day",
};

const SECTION_LABELS: Record<string, string> = {
  supplies:    "Condiments & Supplies",
  packaging:   "Packaging",
  prep:        "Prepared Ingredients",
  toppings:    "Toppings & Flakes",
  rolls:       "Sushi Rolls",
  hot_section: "Hot Section",
  base_roll:   "Base Roll",
  backup:      "Backup (Working Fridge)",
  extra:       "Extra Items",
};

// ─── Helpers ─────────────────────────────────────────────────────────────────

function todayStr() { return isoToday(); }
let _k = 0;
function nextKey() { return `fl_${++_k}`; }

function emptyFreeLine(): FreeLineItem {
  return { _key: nextKey(), item_type: "ingredient", item_id: null,
           item_name_snapshot: "", item_category: "", quantity: "1", unit: "pcs", notes: "" };
}

async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const auth = getAuth();
  const res = await fetch(path, {
    ...options,
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(getAuthHeaders(auth) ?? {}),
      ...(options.headers ?? {}),
    },
  });
  const text = await res.text();
  if (!res.ok) {
    let detail = text;
    try {
      const j = text ? JSON.parse(text) : {};
      detail = j?.detail || j?.message || text;
    } catch { /* text is non-JSON (e.g. HTML error page) — use as-is */ }
    throw new Error(detail || `HTTP ${res.status}`);
  }
  return (text ? JSON.parse(text) : {}) as T;
}

// ─── Item Search Combobox ─────────────────────────────────────────────────────

function ItemSearch({ city, onSelect }: { city: City; onSelect: (item: SearchItem) => void }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const debRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Compute dropdown position inline during render (avoids 2-render flash)
  // backdrop-blur on parent creates a stacking context, so we use position:fixed
  // relative to the nearest backdrop-filter ancestor (the card itself).
  // We measure the card instead to get relative coordinates.
  const dropdownStyle = React.useMemo((): React.CSSProperties => {
    if (!open || typeof window === "undefined") return { display: "none" };
    // Get the input's bounding rect relative to viewport
    const inputEl = inputRef.current;
    if (!inputEl) return { display: "none" };
    const rect = inputEl.getBoundingClientRect();
    // Find the nearest ancestor that has backdrop-filter (the GLASS_CARD)
    // and compute position relative to it instead of viewport.
    let parent = inputEl.parentElement;
    let offsetParentRect = { top: 0, left: 0 };
    while (parent) {
      const style = window.getComputedStyle(parent);
      if (style.backdropFilter && style.backdropFilter !== "none") {
        const pr = parent.getBoundingClientRect();
        offsetParentRect = { top: pr.top, left: pr.left };
        break;
      }
      parent = parent.parentElement;
    }
    const FOOTER_H = 110;
    const GAP = 4;
    const available = window.innerHeight - rect.bottom - FOOTER_H - GAP;
    return {
      position: "absolute",
      top: rect.bottom - offsetParentRect.top + GAP,
      left: rect.left - offsetParentRect.left,
      width: rect.width,
      maxHeight: Math.max(180, available),
      zIndex: 9999,
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, results]);

  const search = useCallback(async (q: string) => {
    if (!q.trim()) { setResults([]); setOpen(false); return; }
    setLoading(true);
    try {
      const data = await apiFetch<{ items: SearchItem[] }>(
        `/api/admin/disposal/items/search?city=${city}&q=${encodeURIComponent(q)}&limit=50`
      );
      setResults(data.items ?? []);
      setOpen(true);
    } catch { setResults([]); }
    finally { setLoading(false); }
  }, [city]);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  return (
    <div ref={wrapRef}>
      <input
        ref={inputRef}
        className={`${INPUT_CLASS} py-3 text-base`}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          if (debRef.current) clearTimeout(debRef.current);
          debRef.current = setTimeout(() => search(e.target.value), 250);
        }}
        placeholder="Search item name to add..."
        autoComplete="off"
      />
      {loading && <div className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-zinc-500">searching...</div>}
      {open && results.length > 0 && (
        <div className="rounded-xl border border-white/10 bg-zinc-900 shadow-2xl overflow-y-auto" style={dropdownStyle}>
          {results.map((item) => (
            <button key={`${item.item_type}_${item.id}`} type="button"
              onMouseDown={() => { onSelect(item); setQuery(""); setResults([]); setOpen(false); }}
              className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm hover:bg-violet-500/15 active:bg-violet-500/25 transition-colors">
              <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wider text-zinc-500 w-12">
                {item.item_type === "menu_item" ? "MENU" : "INGR"}
              </span>
              <span className="flex-1 text-white">{item.name}</span>
              <span className="shrink-0 text-xs text-violet-400">{item.default_unit}</span>
            </button>
          ))}
        </div>
      )}
      {open && !loading && results.length === 0 && query.trim() && (
        <div className="mt-1 w-full rounded-xl border border-white/10 bg-zinc-900 px-4 py-3 text-sm text-zinc-500 shadow-2xl" style={dropdownStyle}>
          No items found
        </div>
      )}
    </div>
  );
}

// ─── Salmon Portioning Section ────────────────────────────────────────────────

function pctColor(pct: number, parMin: number | null, parMax: number, alertDelta: number) {
  if (parMin !== null && pct < parMin - alertDelta) return { text: "text-red-400", bg: "bg-red-500/15 border-red-500/30" };
  if (parMin !== null && pct < parMin) return { text: "text-yellow-400", bg: "bg-yellow-500/12 border-yellow-500/25" };
  if (pct > parMax + alertDelta) return { text: "text-red-400", bg: "bg-red-500/15 border-red-500/30" };
  if (pct > parMax) return { text: "text-yellow-400", bg: "bg-yellow-500/12 border-yellow-500/25" };
  return { text: "text-emerald-400", bg: "bg-emerald-500/12 border-emerald-500/25" };
}

/**
 * The salmon boxes, in the order the kitchen weighs them (yuejim, 2026-12-13).
 * Before: Whole Salmon, Main Portion, Scrap — Decoration / Gunkan / Hosomaki,
 * Salmon Skin. Each box has its own photo, sent with the box's name so the
 * record says which photo is which even when one is skipped.
 */
type SalmonBox = "total" | "main" | "skin" | "belly" | "disposal";
const SALMON_BOXES: { key: SalmonBox; label: string; hint: string; placeholder: string }[] = [
  { key: "total",    label: "Total Weight",             hint: "100% reference",                        placeholder: "e.g. 5.20" },
  { key: "main",     label: "Main Portion",             hint: "Par ≥67.5% | Alert if <65% or >70%",    placeholder: "e.g. 3.60" },
  { key: "skin",     label: "Salmon Skin",              hint: "Par ≤22.5% | Alert if >25%",            placeholder: "e.g. 1.10" },
  { key: "belly",    label: "Salmon Belly / Tail Meat", hint: "No par set yet",                        placeholder: "e.g. 0.40" },
  { key: "disposal", label: "Scrap / Disposal",         hint: "No par set yet",                        placeholder: "e.g. 0.10" },
];
const SALMON_EXTRA = "Extra";
const SALMON_PHOTO_SLOTS = [...SALMON_BOXES.map((b) => b.label), SALMON_EXTRA];
const NEUTRAL = { text: "text-zinc-200", bg: "bg-white/5 border-white/10" };
const emptySalmonKg = (): Record<SalmonBox, string> => ({ total: "", main: "", skin: "", belly: "", disposal: "" });
const emptySalmonPhotos = (): (File | null)[] => SALMON_PHOTO_SLOTS.map(() => null);

function SalmonPortioningSection({
  enabled, onToggle, kg, onKg, photos, onPhoto,
}: {
  enabled: boolean; onToggle: () => void;
  kg: Record<SalmonBox, string>; onKg: (box: SalmonBox, v: string) => void;
  photos: (File | null)[]; onPhoto: (index: number, f: File | null) => void;
}) {
  const photoInputRefs = useRef<(HTMLInputElement | null)[]>([]);
  const num = (b: SalmonBox) => parseFloat(kg[b]) || 0;
  const whole = num("total");
  const pctOf = (b: SalmonBox) => (whole > 0 ? Math.round(num(b) / whole * 10000) / 100 : 0);
  const mainPct = pctOf("main"), skinPct = pctOf("skin");
  const accounted = num("main") + num("skin") + num("belly") + num("disposal");
  const gap = Math.round((whole - accounted) * 100) / 100;

  const hasAlert = whole > 0 && (mainPct < 65.0 || mainPct > 70.0 || skinPct > 25.0);

  return (
    <div className={`${GLASS_CARD} p-4 sm:p-6`}>
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-3">
          <h2 className={T_CARD_TITLE}>Salmon Portioning</h2>
          <span className="text-xs text-zinc-500">Yield Control</span>
        </div>
        <label className="flex items-center gap-2 cursor-pointer select-none">
          <input type="checkbox" checked={enabled} onChange={onToggle}
            className="w-4 h-4 accent-violet-500" />
          <span className="text-sm text-zinc-300">Done today</span>
        </label>
      </div>

      {enabled && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {SALMON_BOXES.map((b) => (
              <div key={b.key}>
                <label htmlFor={`salmon-${b.key}`} className={`${T_LABEL} block mb-1`}>{b.label} (kg)</label>
                <p className="text-xs text-zinc-500 mb-1.5">{b.hint}</p>
                <input id={`salmon-${b.key}`} type="number" step="0.01" min="0" className={`${INPUT_CLASS} py-3 text-base`}
                  value={kg[b.key]} onChange={(e) => onKg(b.key, e.target.value)} placeholder={b.placeholder} />
              </div>
            ))}
          </div>

          {whole > 0 && (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {[
                { label: "Main Portion", pct: mainPct, style: pctColor(mainPct, 67.5, 67.5, 2.5) },
                { label: "Salmon Skin", pct: skinPct, style: pctColor(skinPct, null, 22.5, 2.5) },
                { label: "Belly / Tail Meat", pct: pctOf("belly"), style: NEUTRAL },
                { label: "Scrap / Disposal", pct: pctOf("disposal"), style: NEUTRAL },
              ].map(({ label, pct, style }) => (
                <div key={label} className={`rounded-xl border p-2.5 text-center ${style.bg}`}>
                  <p className="text-xs text-zinc-400 mb-0.5">{label}</p>
                  <p className={`text-lg font-bold font-mono tabular-nums ${style.text}`}>{pct.toFixed(1)}%</p>
                </div>
              ))}
            </div>
          )}

          {whole > 0 && accounted > 0 && Math.abs(gap) >= 0.01 && (
            <p data-testid="salmon-gap" className={`text-xs ${gap < 0 ? "text-red-300" : "text-zinc-400"}`}>
              {gap < 0
                ? `The parts add up to ${accounted.toFixed(2)} kg — ${(-gap).toFixed(2)} kg more than the Total Weight. Check the weights.`
                : `The parts add up to ${accounted.toFixed(2)} kg of ${whole.toFixed(2)} kg — ${gap.toFixed(2)} kg not in any box.`}
            </p>
          )}

          {hasAlert && (
            <p className="text-xs text-yellow-300 bg-yellow-500/10 border border-yellow-500/25 rounded-lg px-3 py-2">
              Par level deviation detected — management will be notified via inbox alert
            </p>
          )}

          <div>
            <label className={`${T_LABEL} block mb-1.5`}>
              Photos <span className="text-zinc-500 font-normal">(one for each box — Extra is optional)</span>
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {SALMON_PHOTO_SLOTS.map((slotLabel, idx) => {
                const file = photos[idx] ?? null;
                const extra = slotLabel === SALMON_EXTRA;
                return (
                  <div key={slotLabel} className={`rounded-xl border p-3 ${file ? "border-emerald-500/40 bg-emerald-500/5" : "border-white/10 bg-white/2"}`}>
                    <input
                      ref={(el) => { photoInputRefs.current[idx] = el; }}
                      type="file"
                      accept="image/*"
                      capture="environment"
                      className="hidden"
                      aria-label={`${slotLabel} photo`}
                      onChange={(e) => {
                        onPhoto(idx, e.target.files?.[0] ?? null);
                        e.target.value = "";
                      }}
                    />
                    <p className="text-xs font-medium text-zinc-300 mb-2">{slotLabel}</p>
                    {file ? (
                      <div className="space-y-1.5">
                        <p className="text-xs text-emerald-400 break-all leading-snug">{file.name}</p>
                        <div className="flex gap-2">
                          <button type="button" onClick={() => photoInputRefs.current[idx]?.click()}
                            className="text-xs text-zinc-400 hover:text-white transition-colors">Change</button>
                          <button type="button" onClick={() => onPhoto(idx, null)}
                            className="text-xs text-red-400 hover:text-red-300 transition-colors">Remove</button>
                        </div>
                      </div>
                    ) : (
                      <button type="button" onClick={() => photoInputRefs.current[idx]?.click()}
                        className={`${SMALL_BUTTON} w-full justify-center text-xs py-1.5`}>
                        {extra ? "Add Extra" : "Take / Upload"}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Past Reports Panel ───────────────────────────────────────────────────────

function PastReports({ city, branchCode, isAdmin }: { city: City; branchCode: BranchCode; isAdmin: boolean }) {
  const [reports, setReports] = useState<BackupReport[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [expanded, setExpanded] = useState<number | null>(null);
  const [expandedSection, setExpandedSection] = useState<string | null>(null);
  const [dateFrom, setDateFrom] = useState(() => {
    const d = new Date(); d.setDate(d.getDate() - 7); return isoDate(d);
  });
  const [dateTo, setDateTo] = useState(todayStr);

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const p = new URLSearchParams({ city, branch_code: branchCode, date_from: dateFrom, date_to: dateTo, limit: "30" });
      const data = await apiFetch<{ reports: BackupReport[] }>(`/api/admin/backup/reports?${p}`);
      setReports(data.reports ?? []);
    } catch (e: unknown) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setLoading(false); }
  }, [city, branchCode, dateFrom, dateTo]);

  useEffect(() => { load(); }, [load]);

  const handleDelete = async (id: number) => {
    if (!confirm("Delete this backup report?")) return;
    try {
      await apiFetch(`/api/admin/backup/report/${id}?city=${city}`, { method: "DELETE" });
      setReports((prev) => prev.filter((r) => r.id !== id));
    } catch (e: unknown) { alert(e instanceof Error ? e.message : String(e)); }
  };

  const groupBySection = (lines: BackupReportLine[]) => {
    const groups: Record<string, BackupReportLine[]> = {};
    for (const l of lines) {
      const s = l.section || "extra";
      if (!groups[s]) groups[s] = [];
      groups[s].push(l);
    }
    return groups;
  };

  return (
    <div className={`${GLASS_CARD} p-4 sm:p-6 mt-4`}>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <h2 className={T_CARD_TITLE}>Past Reports</h2>
        <div className="flex flex-wrap items-center gap-2">
          <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)}
            className="rounded-xl border border-white/10 bg-white/6 px-3 py-2.5 text-sm text-white outline-none focus:border-violet-500/50 w-36" />
          <span className="text-zinc-500 text-sm">–</span>
          <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)}
            className="rounded-xl border border-white/10 bg-white/6 px-3 py-2.5 text-sm text-white outline-none focus:border-violet-500/50 w-36" />
          <button onClick={load} className={SMALL_BUTTON}>Reload</button>
        </div>
      </div>
      {error && <p className="text-sm text-red-400 mb-3">{error}</p>}
      {loading && <p className="text-sm text-zinc-500">Loading...</p>}
      {!loading && reports.length === 0 && <p className="text-sm text-zinc-500">No reports found.</p>}

      <div className="space-y-2">
        {reports.map((r) => {
          const groups = groupBySection(r.lines ?? []);
          const nonZero = (r.lines ?? []).filter(l => Number(l.quantity) > 0).length;
          return (
            <div key={r.id} className="rounded-xl border border-white/8 bg-white/3 overflow-hidden">
              <div className="flex flex-wrap items-center gap-3 px-4 py-3 cursor-pointer hover:bg-white/5 active:bg-white/8 transition-colors"
                onClick={() => setExpanded(expanded === r.id ? null : r.id)}>
                <span className="text-sm font-semibold text-white">{r.report_date}</span>
                <span className="text-xs text-zinc-400">{r.branch_code}</span>
                <span className={BADGE_INFO}>{r.shift}</span>
                <span className="text-xs text-zinc-400">by {r.reported_by}</span>
                <span className="text-xs text-zinc-500 ml-auto">{nonZero} item{nonZero !== 1 ? "s" : ""}</span>
                {r.salmon_yield && (() => {
                  const sy = r.salmon_yield;
                  const mainPct = sy.whole_weight_g > 0 ? sy.main_portion_g / sy.whole_weight_g * 100 : 0;
                  const oldForm = sy.disposal_g == null;
                  const alert = sy.whole_weight_g > 0 && (
                    mainPct < 65 || mainPct > 70 ||
                    (oldForm && sy.scrap_g / sy.whole_weight_g * 100 > 12.5) ||
                    sy.skin_g  / sy.whole_weight_g * 100 > 25
                  );
                  return (
                    <span className={`text-xs font-semibold px-2 py-0.5 rounded-full border ${
                      alert
                        ? "text-yellow-300 bg-yellow-500/12 border-yellow-500/25"
                        : "text-emerald-300 bg-emerald-500/12 border-emerald-500/25"
                    }`}>
                      Salmon {mainPct.toFixed(1)}% main
                    </span>
                  );
                })()}
                {isAdmin && (
                  <button onClick={(e) => { e.stopPropagation(); handleDelete(r.id); }}
                    className="text-xs text-red-400 hover:text-red-300 transition-colors px-2 py-1">
                    Delete
                  </button>
                )}
              </div>

              {expanded === r.id && (
                <div className="border-t border-white/8 px-4 py-3 space-y-3">
                  {r.notes && <p className="text-xs text-zinc-400 italic">{r.notes}</p>}
                  {r.salmon_yield && (() => {
                    const sy = r.salmon_yield;
                    const w = sy.whole_weight_g;
                    const pct = (g: number) => (w > 0 ? (g / w * 100).toFixed(1) : "—");
                    const oldForm = sy.disposal_g == null;
                    const parts: [string, number][] = oldForm
                      ? [["Main", sy.main_portion_g], ["Scrap", sy.scrap_g], ["Skin", sy.skin_g]]
                      : [["Main", sy.main_portion_g], ["Skin", sy.skin_g],
                         ["Belly / Tail", sy.belly_g ?? 0], ["Scrap / Disposal", sy.disposal_g ?? 0]];
                    return (
                    <div className="rounded-xl border border-white/10 bg-white/3 p-3">
                      <div className="flex items-center gap-2 mb-2">
                        <span className="text-xs font-semibold uppercase tracking-wider text-zinc-400">Salmon Yield</span>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs text-zinc-300 mb-2">
                        <div><span className="text-zinc-500">{oldForm ? "Whole" : "Total"}: </span>{w}g</div>
                        {parts.map(([label, g]) => (
                          <div key={label}><span className="text-zinc-500">{label}: </span>{g}g <span className="text-zinc-500">({pct(g)}%)</span></div>
                        ))}
                      </div>
                      <div className="flex flex-wrap items-center gap-3">
                        {(() => {
                          const urls: string[] = Array.isArray(r.salmon_yield.photo_urls) && r.salmon_yield.photo_urls.length > 0
                            ? r.salmon_yield.photo_urls
                            : r.salmon_yield.photo_url ? [r.salmon_yield.photo_url] : [];
                          const saved = r.salmon_yield.photo_labels ?? [];
                          return urls.map((url, i) => (
                            <a key={i} href={url} target="_blank" rel="noopener noreferrer"
                              className="text-xs text-violet-400 hover:text-violet-300 transition-colors">
                              {saved[i] || `Photo ${i + 1}`}
                            </a>
                          ));
                        })()}
                        {sy.ai_score !== null && (
                          <span className="text-xs text-zinc-400">
                            AI Score: <span className="text-white font-semibold">{sy.ai_score}</span>
                            {sy.ai_score_note && ` — ${sy.ai_score_note}`}
                          </span>
                        )}
                      </div>
                    </div>
                    );
                  })()}
                  {Object.entries(groups).map(([sec, lines]) => {
                    const hasQty = lines.filter(l => Number(l.quantity) > 0);
                    if (hasQty.length === 0 && sec !== "extra") return null;
                    const sectionKey = `${r.id}_${sec}`;
                    return (
                      <div key={sec}>
                        <button
                          className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-500 hover:text-zinc-300 transition-colors mb-1 py-1"
                          onClick={() => setExpandedSection(expandedSection === sectionKey ? null : sectionKey)}
                        >
                          <span>{SECTION_LABELS[sec] ?? sec}</span>
                          <span className="text-violet-500">({hasQty.length})</span>
                          <span>{expandedSection === sectionKey ? "▲" : "▼"}</span>
                        </button>
                        {expandedSection === sectionKey && (
                          <table className="w-full text-sm">
                            <tbody>
                              {hasQty.map((l) => (
                                <tr key={l.id} className={TABLE_ROW}>
                                  <td className={`${TABLE_CELL} text-white`}>{l.item_name_snapshot}</td>
                                  <td className={`${TABLE_CELL} text-right font-mono text-violet-300`}>{l.quantity}</td>
                                  <td className={`${TABLE_CELL} text-zinc-400 pl-1`}>{l.unit}</td>
                                  <td className={`${TABLE_CELL} text-zinc-500 text-xs hidden sm:table-cell`}>{l.notes}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ─── Shortage color helpers ───────────────────────────────────────────────────

function shortageColor(std: StandardSpec | undefined, rawVal: string): "ok" | "warn" | "low" | "none" {
  if (!std || rawVal === "") return "none";
  const val = parseFloat(rawVal);
  if (isNaN(val)) return "none";
  if (val >= std.min) return "ok";
  if (val >= std.min * 0.7) return "warn";
  return "low";
}

const QTY_INPUT_COLOR: Record<"ok" | "warn" | "low" | "none", string> = {
  ok:   "border-green-500/40 bg-green-500/8 text-green-200 focus:border-green-400/60",
  warn: "border-yellow-500/40 bg-yellow-500/8 text-yellow-200 focus:border-yellow-400/60",
  low:  "border-red-500/40 bg-red-500/8 text-red-200 focus:border-red-400/60",
  none: "border-white/10 bg-white/6 text-white focus:border-violet-500/50",
};

// ─── Percentage Selector (Feature ④) ─────────────────────────────────────────

const PCT_LEVELS = [0, 25, 50, 75, 100] as const;

function PercentageSelector({
  value,
  standard,
  onChange,
}: {
  value: string;
  standard: number;
  onChange: (val: string) => void;
}) {
  const current = parseInt(value);
  const hasValue = !isNaN(current);

  return (
    <div className="flex gap-0.5 w-full">
      {PCT_LEVELS.map((pct) => {
        const isSelected = hasValue && current === pct;
        // min-w-0 as well as flex-1: a flex item's default min-width is
        // auto, so "100%" at 11px set a floor of about 30px each and five of
        // them plus gaps came to ~158px in a ~155px column. The buttons went
        // over the card edge and into the next one.
        let btnCls = "flex-1 min-w-0 rounded-md px-0 py-2.5 text-[10px] font-bold transition-colors border ";
        if (isSelected) {
          if (pct >= standard) btnCls += "bg-green-500/25 text-green-300 border-green-500/50";
          else if (pct >= standard - 25) btnCls += "bg-yellow-500/25 text-yellow-300 border-yellow-500/50";
          else btnCls += "bg-red-500/25 text-red-300 border-red-500/50";
        } else {
          btnCls += "bg-white/4 text-zinc-500 border-white/8 hover:bg-white/10 hover:text-zinc-300 active:bg-white/15";
        }
        return (
          <button
            key={pct}
            type="button"
            onClick={() => onChange(isSelected ? "" : String(pct))}
            className={btnCls}
            title={`${pct}% (standard: ${standard}%)`}
          >
            {/* No % on the button. Two columns on a 375px phone leave each of
                these 22px, and "100%" does not fit in 22px -- the text was
                clipped inside its own box on four of the five. The line
                directly above already says what the number is a percentage
                of, so the sign is the part that can go. */}
            {pct}
          </button>
        );
      })}
    </div>
  );
}

// ─── Template Section Block (mobile-first) ────────────────────────────────────

function TemplateSectionBlock({
  section,
  qty,
  unitOverrides,
  onChange,
  onUnitChange,
  standards,
}: {
  section: TemplateSection;
  qty: TemplateQty;
  unitOverrides: TemplateUnits;
  onChange: (key: string, val: string) => void;
  onUnitChange: (key: string, unit: string) => void;
  standards: Record<string, StandardSpec>;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const filledCount = section.items.filter((i) => (qty[i.key] ?? "") !== "").length;

  // Count shortages in this section
  const shortageCount = section.items.filter((i) => {
    const v = qty[i.key] ?? "";
    return v !== "" && shortageColor(standards[i.key], v) !== "ok" && shortageColor(standards[i.key], v) !== "none";
  }).length;

  return (
    <div className="rounded-xl border border-white/8 bg-white/3 overflow-hidden">
      {/* Section header — tall enough for thumb tap */}
      <button
        type="button"
        onClick={() => setCollapsed((v) => !v)}
        className="flex w-full items-center justify-between px-4 py-4 hover:bg-white/5 active:bg-white/8 transition-colors"
      >
        <div className="flex items-center gap-2.5">
          <span className="text-base font-semibold text-white">{section.label}</span>
          {filledCount > 0 && (
            <span className="text-xs font-semibold text-violet-400 bg-violet-500/15 px-2 py-0.5 rounded-full">
              {filledCount}
            </span>
          )}
          {shortageCount > 0 && (
            <span className="text-xs font-semibold text-red-400 bg-red-500/15 px-2 py-0.5 rounded-full">
              ⚠ {shortageCount} low
            </span>
          )}
        </div>
        <span className="text-zinc-500 text-base">{collapsed ? "▼" : "▲"}</span>
      </button>

      {!collapsed && (
        <div className="border-t border-white/8 px-4 py-4">
          {/* 2-col on mobile, 3-col on sm */}
          <div className="grid grid-cols-2 gap-x-3 gap-y-4 sm:grid-cols-3">
            {section.items.map((item) => {
              const std = standards[item.key];
              const isPct = std?.type === "pct";
              const color = shortageColor(std, qty[item.key] ?? "");

              return (
                // min-w-0, or the grid column cannot shrink to its 1fr share:
                // a grid item defaults to min-width:auto, so the widest thing
                // inside sets the column's floor. That is what pushed the
                // percentage buttons past the card edge and squeezed the names
                // down to one letter per line on a phone.
                <div key={item.key} className="min-w-0">
                  {/* Name and standard stacked rather than side by side. On the
                      same line they compete for a 165px column, and the one
                      that loses is the item name -- which is the half you
                      cannot do without. */}
                  <div className="mb-1">
                    <label className="block text-xs leading-tight text-zinc-400 break-words">
                      {item.display ?? item.label}
                    </label>
                    {std && (
                      <span className="block text-[9px] font-semibold text-zinc-600 tabular-nums">
                        {std.label}
                      </span>
                    )}
                  </div>

                  {isPct ? (
                    <PercentageSelector
                      value={qty[item.key] ?? ""}
                      standard={(std as { type: "pct"; min: number; label: string }).min}
                      onChange={(v) => onChange(item.key, v)}
                    />
                  ) : (
                    <div className="flex items-center gap-1">
                      <input
                        type="number"
                        inputMode="numeric"
                        min="0"
                        step="1"
                        className={`w-full rounded-lg border px-2 py-3 text-base text-right outline-none focus:ring-1 focus:ring-violet-500/20 transition-colors ${QTY_INPUT_COLOR[color]}`}
                        value={qty[item.key] ?? ""}
                        placeholder="—"
                        onChange={(e) => onChange(item.key, e.target.value)}
                      />
                      <SelectDark
                        className="shrink-0 w-12 rounded-lg border border-white/10 bg-zinc-900 px-0.5 py-3 text-[10px] text-zinc-400 outline-none focus:border-violet-500/50 cursor-pointer text-center appearance-none"
                        value={unitOverrides[item.key] ?? item.unit}
                        onChange={(v) => onUnitChange(item.key, v)}
                        options={unitOptionsFor(item.unit).map((u) => ({ value: u, label: u }))}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Free Line Card (mobile-friendly stacked layout) ─────────────────────────

function FreeLineCard({
  line,
  onUpdate,
  onRemove,
}: {
  line: FreeLineItem;
  onUpdate: (patch: Partial<FreeLineItem>) => void;
  onRemove: () => void;
}) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/4 p-3 space-y-2">
      {/* Item name + remove button */}
      <div className="flex items-start justify-between gap-2">
        <span className="text-sm font-medium text-white flex-1 leading-snug">{line.item_name_snapshot}</span>
        <button type="button" onClick={onRemove}
          className="shrink-0 w-8 h-8 flex items-center justify-center rounded-lg text-zinc-500 hover:text-red-400 hover:bg-red-500/10 active:bg-red-500/20 transition-colors text-lg leading-none">
          &times;
        </button>
      </div>
      {/* Qty + unit row */}
      <div className="flex items-center gap-2">
        <div className="flex-1">
          <label className="block mb-1 text-xs text-zinc-500">Qty</label>
          <input type="number" inputMode="numeric" min="0" step="1"
            className="w-full rounded-lg border border-white/10 bg-white/6 px-3 py-3 text-base text-white text-right outline-none focus:border-violet-500/50"
            value={line.quantity}
            onChange={(e) => onUpdate({ quantity: e.target.value })} />
        </div>
        <div className="w-24">
          <label className="block mb-1 text-xs text-zinc-500">Unit</label>
          <input type="text"
            className="w-full rounded-lg border border-white/10 bg-white/6 px-3 py-3 text-base text-white outline-none focus:border-violet-500/50"
            value={line.unit}
            onChange={(e) => onUpdate({ unit: e.target.value })} />
        </div>
      </div>
      {/* Notes */}
      <input type="text"
        className="w-full rounded-lg border border-white/10 bg-white/6 px-3 py-2 text-sm text-white placeholder:text-zinc-600 outline-none focus:border-violet-500/50"
        value={line.notes}
        onChange={(e) => onUpdate({ notes: e.target.value })}
        placeholder="Notes (optional)" />
    </div>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────

export default function BackupReportPage() {
  const auth = useMemo(() => getAuth(), []);
  const role = auth?.role ?? "";
  const isAdmin = role === "ADMIN" || role === "HQ";
  // Of the 48 people who filed a Manila report in the last 60 days, one can open
  // the par screen. Showing everyone else a way in would only send them to a
  // door that does not open for them.
  const canEditPar = isAdmin || hasChannelAccess("admin.management_par_levels", ["view"], auth);

  // Header
  const [city, setCity] = useState<City>("dubai");
  const [branchCode, setBranchCode] = useState<BranchCode>("BB");
  const [reportDate, setReportDate] = useState(todayStr);
  const [reportedBy, setReportedBy] = useState(auth?.staffName ?? "");
  const [shift, setShift] = useState<Shift>("closing");
  const [headerNotes, setHeaderNotes] = useState("");

  // Template quantities: key → qty
  const [templateQty, setTemplateQty] = useState<TemplateQty>({});

  // Template unit overrides: key → unit (defaults to template default)
  const [templateUnitOverrides, setTemplateUnitOverrides] = useState<TemplateUnits>({});

  // Free-form extra lines
  const [freeLines, setFreeLines] = useState<FreeLineItem[]>([]);

  // Submit state
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [submitSuccess, setSubmitSuccess] = useState("");

  // Salmon portioning
  const [salmonEnabled, setSalmonEnabled] = useState(false);
  const [salmonKg, setSalmonKg] = useState<Record<SalmonBox, string>>(emptySalmonKg);
  const [salmonPhotos, setSalmonPhotos] = useState<(File | null)[]>(emptySalmonPhotos);

  useEffect(() => {
    const branches = BRANCHES[city];
    if (branches.length > 0) setBranchCode(branches[0].code);
  }, [city]);

  // Clear template quantities and unit overrides when switching city to avoid stale keys
  useEffect(() => { setTemplateQty({}); setTemplateUnitOverrides({}); }, [city]);

  const activeSections = city === "manila" ? MANILA_TEMPLATE_SECTIONS : DUBAI_TEMPLATE_SECTIONS;
  const activeStandards = city === "manila" ? MANILA_STANDARDS : {};

  const handleQtyChange = useCallback((key: string, val: string) => {
    setTemplateQty((prev) => ({ ...prev, [key]: val }));
  }, []);

  const handleUnitChange = useCallback((key: string, unit: string) => {
    setTemplateUnitOverrides((prev) => ({ ...prev, [key]: unit }));
  }, []);

  const addFreeItem = useCallback((item: SearchItem) => {
    setFreeLines((prev) => [
      ...prev,
      { _key: nextKey(), item_type: item.item_type, item_id: item.id,
        item_name_snapshot: item.name, item_category: item.category,
        quantity: "1", unit: item.default_unit || "pcs", notes: "" },
    ]);
  }, []);

  const updateFreeLine = useCallback((key: string, patch: Partial<FreeLineItem>) => {
    setFreeLines((prev) => prev.map((l) => l._key === key ? { ...l, ...patch } : l));
  }, []);

  const removeFreeLine = useCallback((key: string) => {
    setFreeLines((prev) => prev.filter((l) => l._key !== key));
  }, []);

  const handleClear = useCallback(() => {
    setTemplateQty({});
    setTemplateUnitOverrides({});
    setFreeLines([]);
    setHeaderNotes("");
    setSubmitSuccess("");
    setSubmitError("");
    setSalmonEnabled(false);
    setSalmonKg(emptySalmonKg());
    setSalmonPhotos(emptySalmonPhotos());
  }, []);

  const handleSubmit = async () => {
    if (!reportedBy.trim()) { setSubmitError("Please enter the reporter name."); return; }

    const lines: object[] = [];

    for (const sec of activeSections) {
      for (const item of sec.items) {
        const rawQty = templateQty[item.key] ?? "";
        if (rawQty === "") continue;
        const qty = parseFloat(rawQty);
        if (isNaN(qty) || qty < 0) continue;
        lines.push({
          section: sec.id,
          item_type: item.item_type,
          item_id: null,
          item_name_snapshot: item.label,
          item_category: item.item_category,
          quantity: qty,
          unit: templateUnitOverrides[item.key] ?? item.unit,
          notes: "",
        });
      }
    }

    // A row with a quantity but no name used to be skipped without a word, so a
    // branch could type a figure, see "submitted", and have it reach nobody.
    // Paranaque lost Fried Garlic and Base Roll 9 twice this way.
    const droppedExtras: string[] = [];
    for (const fl of freeLines) {
      const named = fl.item_name_snapshot.trim();
      const raw = (fl.quantity ?? "").trim();
      const qty = parseFloat(raw);
      // Zero counts, here as in the sections above: "we have none of this" is a
      // reading, not a blank. Only a missing or negative figure is a problem.
      const qtyOk = raw !== "" && !isNaN(qty) && qty >= 0;
      if (!named && raw === "") continue;       // an untouched blank row is fine
      if (!named) { droppedExtras.push(`a row with quantity ${raw} has no item name`); continue; }
      if (!qtyOk) { droppedExtras.push(`"${named}" has no valid quantity`); continue; }
      lines.push({
        section: "extra",
        item_type: fl.item_type,
        item_id: fl.item_id,
        item_name_snapshot: fl.item_name_snapshot,
        item_category: fl.item_category,
        quantity: qty,
        unit: fl.unit,
        notes: fl.notes,
      });
    }

    if (droppedExtras.length > 0) {
      setSubmitError(
        "Extra Items are incomplete and would not be saved: "
        + droppedExtras.join("; ")
        + ". Fill both the item name and the quantity, or clear the row.",
      );
      return;
    }

    const hasSalmon = salmonEnabled && parseFloat(salmonKg.total) > 0;
    if (lines.length === 0 && !hasSalmon) {
      setSubmitError("No items entered. Please fill in at least one quantity, or complete the Salmon Portioning section.");
      return;
    }

    const salmonPayload =
      hasSalmon
        ? {
            whole_weight_g: Math.round((parseFloat(salmonKg.total)    || 0) * 1000),
            main_portion_g: Math.round((parseFloat(salmonKg.main)     || 0) * 1000),
            skin_g:         Math.round((parseFloat(salmonKg.skin)     || 0) * 1000),
            belly_g:        Math.round((parseFloat(salmonKg.belly)    || 0) * 1000),
            disposal_g:     Math.round((parseFloat(salmonKg.disposal) || 0) * 1000),
          }
        : null;

    setSubmitting(true); setSubmitError(""); setSubmitSuccess("");
    try {
      const result = await apiFetch<{ report_id: number; status: string; salmon_yield_id?: number }>(
        "/api/admin/backup/report",
        {
          method: "POST",
          body: JSON.stringify({
            city, branch_code: branchCode, report_date: reportDate,
            reported_by: reportedBy.trim(), shift, notes: headerNotes.trim(), lines,
            ...(salmonPayload ? { salmon_yield: salmonPayload } : {}),
          }),
        }
      );

      // Upload salmon photos (up to 5) sequentially. The report is already
      // saved, so a failure here does not undo it — but it is not silent
      // either. Every one of these failed for as long as the feature has
      // existed: getAuthHeaders sets Content-Type: application/json, which
      // overwrites the multipart boundary and leaves FastAPI with no file
      // (lesson 23). Not one salmon record has a photo. Use getUploadHeaders,
      // and read the response, because a 422 does not throw.
      let photosFailed = 0;
      if (result.salmon_yield_id && salmonPhotos.some(Boolean)) {
        for (const [idx, photo] of salmonPhotos.entries()) {
          if (!photo) continue;
          try {
            const fd = new FormData();
            fd.append("photo", await prepareUpload(photo));
            const label = encodeURIComponent(SALMON_PHOTO_SLOTS[idx] ?? "");
            const res = await fetch(`/api/admin/backup/salmon-photo/${result.salmon_yield_id}?city=${city}&label=${label}`, {
              method: "POST",
              headers: { ...(getUploadHeaders(auth) ?? {}) },
              body: fd,
            });
            if (!res.ok) photosFailed += 1;
          } catch {
            photosFailed += 1;
          }
        }
      }

      setSubmitSuccess(photosFailed
        ? `Report #${result.report_id} submitted — ${photosFailed} photo${photosFailed > 1 ? "s" : ""} could not be uploaded. The report is saved; please add the photo again.`
        : `Report #${result.report_id} submitted.`);
      setTemplateQty({});
      setFreeLines([]);
      setHeaderNotes("");
      setSalmonEnabled(false);
      setSalmonKg(emptySalmonKg());
      setSalmonPhotos(emptySalmonPhotos());
    } catch (e: unknown) {
      setSubmitError(e instanceof Error ? e.message : String(e));
    } finally {
      setSubmitting(false);
    }
  };

  // Count filled items for the submit bar
  const filledCount = activeSections.reduce(
    (n, sec) => n + sec.items.filter((i) => (templateQty[i.key] ?? "") !== "").length,
    freeLines.filter((fl) => fl.item_name_snapshot.trim() && parseFloat(fl.quantity) > 0).length
  );

  // Shortage items: items filled but below standard
  const shortageItems = activeSections.flatMap((sec) =>
    sec.items
      .filter((i) => {
        const v = templateQty[i.key] ?? "";
        const std = activeStandards[i.key];
        return v !== "" && std && shortageColor(std, v) !== "ok" && shortageColor(std, v) !== "none";
      })
      .map((i) => ({
        label: i.label,
        value: templateQty[i.key] ?? "",
        std: activeStandards[i.key]!,
        severity: shortageColor(activeStandards[i.key], templateQty[i.key] ?? "") as "warn" | "low",
      }))
  );

  return (
    <>
      {/* Page scrollable content */}
      <main className="min-h-screen bg-gradient-to-br from-slate-950 via-violet-950/20 to-slate-950 px-3 pt-4 pb-44 sm:px-6 md:pb-32">
        <div className="mx-auto max-w-5xl space-y-4">

          {/* Page header */}
          <div className="flex items-start justify-between gap-3">
            <div>
              <h1 className={T_PAGE_TITLE}>Backup Report</h1>
              <p className="mt-0.5 text-sm text-zinc-500">Kitchen prep & backup stock report</p>
            </div>
            <Link href="/my-shift" className={`${SECONDARY_BUTTON} shrink-0`}>&larr; My Shift</Link>
          </div>

          {/* Report Details */}
          <div className={`${GLASS_CARD} p-4 sm:p-6`}>
            <h2 className={`${T_CARD_TITLE} mb-4`}>Report Details</h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3">
              <div>
                <label className={`${T_LABEL} block mb-1.5`}>City</label>
                <SelectDark
                  className={`${SELECT_CLASS} py-3 text-base`}
                  value={city}
                  onChange={(v) => setCity(v as City)}
                  options={[
                    { value: "dubai", label: "Dubai" },
                    { value: "manila", label: "Manila" },
                  ]}
                />
              </div>
              <div>
                <label className={`${T_LABEL} block mb-1.5`}>Branch</label>
                <SelectDark
                  className={`${SELECT_CLASS} py-3 text-base`}
                  value={branchCode}
                  onChange={(v) => setBranchCode(v as BranchCode)}
                  options={BRANCHES[city].map((b) => ({ value: b.code, label: b.name }))}
                />
              </div>
              <div className="min-w-0 overflow-hidden">
                <label className={`${T_LABEL} block mb-1.5`}>Date</label>
                <input type="date" className={`${INPUT_CLASS} py-3 text-base`} value={reportDate}
                  onChange={(e) => setReportDate(e.target.value)} />
              </div>
              <div>
                <label className={`${T_LABEL} block mb-1.5`}>Reported By</label>
                <input type="text" className={`${INPUT_CLASS} py-3 text-base`} value={reportedBy}
                  onChange={(e) => setReportedBy(e.target.value)} placeholder="Staff name" />
              </div>
              <div>
                <label className={`${T_LABEL} block mb-1.5`}>Shift</label>
                <SelectDark
                  className={`${SELECT_CLASS} py-3 text-base`}
                  value={shift}
                  onChange={(v) => setShift(v as Shift)}
                  options={SHIFT_OPTIONS.map((s) => ({ value: s, label: SHIFT_LABELS[s] }))}
                />
              </div>
              <div>
                <label className={`${T_LABEL} block mb-1.5`}>Notes (optional)</label>
                <input type="text" className={`${INPUT_CLASS} py-3 text-base`} value={headerNotes}
                  onChange={(e) => setHeaderNotes(e.target.value)} placeholder="e.g. holiday, event..." />
              </div>
            </div>
          </div>

          {/* Fixed Template Sections */}
          <div className={`${GLASS_CARD} p-4 sm:p-6`}>
            <div className="flex items-center justify-between mb-4">
              <h2 className={T_CARD_TITLE}>Fixed Items</h2>
              <div className="flex items-center gap-3">
                <span className={`${T_CAPTION} text-zinc-500 text-xs`}>
                  Blank = skip · 0 = confirm zero
                </span>
                {/* The targets these counts are judged against live on another
                    screen, reachable only as a tab under BO Dashboard. Nobody
                    had ever saved a value there: 228 par rows, none of them
                    entered by hand. The question "where do I change the par?"
                    is asked here, so the way there belongs here -- and only for
                    the people who can actually open it, or it is a dead end. */}
                {canEditPar ? (
                  <Link
                    href="/admin/management/par-levels"
                    className="text-xs text-violet-300 hover:text-violet-200 underline underline-offset-2"
                  >
                    Par levels
                  </Link>
                ) : null}
              </div>
            </div>
            <div className="space-y-3">
              {activeSections.map((sec) => (
                <TemplateSectionBlock
                  key={sec.id}
                  section={sec}
                  qty={templateQty}
                  unitOverrides={templateUnitOverrides}
                  onChange={handleQtyChange}
                  onUnitChange={handleUnitChange}
                  standards={activeStandards}
                />
              ))}
            </div>
          </div>

          {/* ① Shortage Alert Panel */}
          {shortageItems.length > 0 && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/8 p-4">
              <div className="flex items-center gap-2 mb-3">
                <span className="text-base">⚠️</span>
                <span className="text-sm font-semibold text-red-300">
                  {shortageItems.length} item{shortageItems.length > 1 ? "s" : ""} below standard
                </span>
              </div>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {shortageItems.map(({ label, value, std, severity }) => (
                  <div key={label}
                    className={`flex items-center justify-between rounded-lg px-3 py-2 text-xs ${
                      severity === "low"
                        ? "bg-red-500/15 border border-red-500/25"
                        : "bg-yellow-500/12 border border-yellow-500/22"
                    }`}>
                    <span className={severity === "low" ? "text-red-200" : "text-yellow-200"}>{label}</span>
                    <span className="font-mono font-semibold tabular-nums ml-2">
                      {std.type === "pct" ? `${value}%` : value}
                      <span className="text-zinc-500 font-normal ml-1">/ {std.label}</span>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Free-form Extra Section */}
          <div className={`${GLASS_CARD} p-4 sm:p-6 relative z-20`}>
            <div className="flex items-center justify-between mb-4">
              <h2 className={T_CARD_TITLE}>Extra Items</h2>
              <span className={BADGE_WARNING}>Free Entry</span>
            </div>
            <div className="mb-4">
              <label className={`${T_LABEL} block mb-1.5`}>Search & add item</label>
              <ItemSearch city={city} onSelect={addFreeItem} />
            </div>

            {freeLines.length > 0 && (
              <div className="space-y-2 mb-3">
                {freeLines.map((fl) => (
                  <FreeLineCard
                    key={fl._key}
                    line={fl}
                    onUpdate={(patch) => updateFreeLine(fl._key, patch)}
                    onRemove={() => removeFreeLine(fl._key)}
                  />
                ))}
              </div>
            )}

            <button type="button" onClick={() => setFreeLines((prev) => [...prev, emptyFreeLine()])}
              className={SMALL_BUTTON}>+ Add blank line</button>
          </div>

          {/* Salmon Portioning / Yield Control */}
          <SalmonPortioningSection
            enabled={salmonEnabled}
            onToggle={() => setSalmonEnabled((v) => !v)}
            kg={salmonKg}
            onKg={(box, v) => setSalmonKg((prev) => ({ ...prev, [box]: v }))}
            photos={salmonPhotos}
            onPhoto={(idx, f) => setSalmonPhotos((prev) => { const next = [...prev]; next[idx] = f; return next; })}
          />

          {/* Past Reports */}
          <PastReports city={city} branchCode={branchCode} isAdmin={isAdmin} />

        </div>
      </main>

      {/* Sticky submit bar */}
      <div className="fixed bottom-14 md:bottom-0 inset-x-0 z-[60] bg-slate-950/95 backdrop-blur border-t border-white/8 px-4 py-3 sm:px-6">
        <div className="mx-auto max-w-5xl flex items-center gap-3">
          <button
            onClick={handleSubmit}
            disabled={submitting}
            className={`${PRIMARY_BUTTON} flex-1 py-3.5 text-base justify-center`}
          >
            {submitting ? "Submitting..." : "Submit Report"}
          </button>
          <button type="button" onClick={handleClear} className={`${SECONDARY_BUTTON} py-3.5`}>
            Clear
          </button>
          {filledCount > 0 && !submitSuccess && (
            <span className="text-xs text-zinc-500 hidden sm:block">{filledCount} items filled</span>
          )}
          {shortageItems.length > 0 && !submitSuccess && (
            <span className="text-xs font-semibold text-red-400 hidden sm:block">
              ⚠ {shortageItems.length} below standard
            </span>
          )}
        </div>
        {(submitError || submitSuccess) && (
          <div className="mx-auto max-w-5xl mt-1">
            {submitError && <p className="text-sm text-red-400">{submitError}</p>}
            {submitSuccess && <p className="text-sm text-emerald-400">{submitSuccess}</p>}
          </div>
        )}
      </div>
    </>
  );
}
