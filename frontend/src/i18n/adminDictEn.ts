import type { TranslationDict } from "./translate";
import { ADMIN_EN_1 } from "./adminDictEn1";
import { ADMIN_EN_2 } from "./adminDictEn2";
import { ADMIN_EN_3 } from "./adminDictEn3";

export const ADMIN_EN: TranslationDict = {
  ...ADMIN_EN_1,
  ...ADMIN_EN_2,
  ...ADMIN_EN_3,
};
