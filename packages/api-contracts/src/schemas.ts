import { z } from "zod";

export const AddHoldingSchema = z.object({
  ticker: z.string().min(1).max(20).transform((s) => s.toUpperCase()),
  units: z.number().positive().max(1e9),
  dateBought: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  price: z.number().positive().max(1e9).optional(),
  bucket: z.enum(["Fund", "Stock"] as const).default("Stock"),
  allocTarget: z.number().min(0).max(100).default(0),
  deductCash: z.boolean().default(false),
});

export const AddLotSchema = z.object({
  ticker: z.string().min(1).max(20),
  units: z.number().positive().max(1e9),
  price: z.number().positive().max(1e9),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  deductCash: z.boolean().default(true),
});

export const UpdateLotSchema = z.object({
  id: z.number().int().positive(),
  adjustCash: z.boolean().default(false),
  units: z.number().positive().max(1e9),
  price: z.number().positive().max(1e9),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export const SellUnitsSchema = z.object({
  ticker: z.string().min(1).max(20),
  units: z.number().positive().max(1e9),
  price: z.number().positive().max(1e9),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});

export const SaveNotesSchema = z.object({
  ticker: z.string().min(1).max(20),
  thesis: z.string().max(5000),
  bearCase: z.string().max(5000),
});

export const AddCashFlowSchema = z.object({
  type: z.enum(["deposit", "withdrawal"]),
  amountGBP: z.number().positive().max(1e9),
  note: z.string().max(200).default(""),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export const PickSchema = z.object({
  id: z.number().optional(),
  week: z.number().int().positive(),
  company: z.string().min(1),
  ticker: z.string().min(1).transform((s) => s.toUpperCase()),
  sector: z.string().default(""),
  moat: z.string().default(""),
  roic: z.number().default(0),
  pe: z.number().default(0),
  fcfPositive: z.boolean().default(false),
  lowDebt: z.boolean().default(false),
  thesis: z.string().default(""),
  status: z.string().default("watchlist"),
  addedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export const UpdateSettingsSchema = z.object({
  portfolioPublic: z.boolean().optional(),
  theme: z.enum(["dark", "light", "system"]).optional(),
  onboarded: z.boolean().optional(),
  // ISO code for the display/base currency (e.g. "GBP", "USD", "EUR").
  displayCurrency: z.string().min(3).max(3).optional(),
});

export const HistoryRangeSchema = z.enum(["1D", "5D", "15D", "1M", "6M", "YTD", "1Y", "5Y", "All"]);
export const PublicHistoryRangeSchema = HistoryRangeSchema;
export const BenchmarkRangeSchema = z.enum(["1D", "5D", "1M", "6M", "YTD", "1Y", "5Y", "All"]);
export const AnalysisRangeSchema = z.enum(["1M", "6M", "YTD", "1Y", "5Y", "All"]);

export const CreateAlertSchema = z.object({
  ticker: z.string().min(1).max(20).transform((s) => s.toUpperCase()),
  direction: z.enum(["above", "below"]),
  targetPrice: z.number().positive().max(1e9),
});

export const DeleteAlertSchema = z.object({ id: z.number().int() });

export const RegisterDeviceSchema = z.object({
  expoPushToken: z.string().min(1),
  platform: z.enum(["ios", "android"]),
});

export const AddWatchlistSchema = z.object({
  ticker: z
    .string()
    .min(1)
    .max(20)
    .transform((s) => s.toUpperCase()),
});
