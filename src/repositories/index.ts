import { MongoRepository } from "./mongo/mongo-repo.js";
import { SeoRepository } from "./mongo/seo.repo.js";
import { TranslationRepository } from "./mongo/translation.repo.js";
import { ConsentRepository, ContactRepository, VisitorRepository } from "./mongo/crm.repo.js";
import { CrmSettingsRepository, NotificationRepository } from "./mongo/notifications.repo.js";
import { BookingRepository, QuoteRepository } from "./mongo/sales.repo.js";
import { SubscriberRepository } from "./mongo/newsletter.repo.js";
import { DemoRepository } from "./mongo/demo.repo.js";
import { ReelLikeRepository } from "./mongo/reel-like.repo.js";
import { MongoSingletonRepository } from "./mongo/mongo-singleton-repo.js";
import { ChatRepository } from "./mongo/chat.repo.js";
import { AnalyticsRepository } from "./mongo/analytics.repo.js";
import { ArticleImportRepository } from "./mongo/article-import.repo.js";
import { ArticleTranslationRepository } from "./mongo/article-translation.repo.js";
import { AdsRepository } from "./mongo/ads.repo.js";
import { AdminUserRepository } from "./mongo/admin-user.repo.js";
import { LeadModel } from "../models/lead.model.js";
import { contentModels } from "../models/content.model.js";
import { SettingsModel } from "../models/settings.model.js";
import { MediaModel } from "../models/media.model.js";
import type { Repository, SingletonRepository } from "./types.js";
import type {
  Lead,
  ContentItem,
  ContentCollection,
  SiteSettings,
  MediaItem,
} from "../shared/types/index.js";

/**
 * THE seam. Everything above this file only knows about the `Repository` /
 * `SingletonRepository` interfaces in `./types.ts` (plus the bespoke
 * `ChatRepository` shape for chat). To move off MongoDB later, swap the
 * classes instantiated below for new implementations of the same interfaces —
 * no route or service code needs to change.
 */

const contentRepos: Record<ContentCollection, Repository<ContentItem>> = {
  projects: new MongoRepository<ContentItem>(contentModels.projects),
  services: new MongoRepository<ContentItem>(contentModels.services),
  solutions: new MongoRepository<ContentItem>(contentModels.solutions),
  testimonials: new MongoRepository<ContentItem>(contentModels.testimonials),
  faqs: new MongoRepository<ContentItem>(contentModels.faqs),
  blogPosts: new MongoRepository<ContentItem>(contentModels.blogPosts),
  aboutSections: new MongoRepository<ContentItem>(contentModels.aboutSections),
  legalPages: new MongoRepository<ContentItem>(contentModels.legalPages),
  promos: new MongoRepository<ContentItem>(contentModels.promos),
  markets: new MongoRepository<ContentItem>(contentModels.markets),
};

const defaultSettings: SiteSettings = {
  siteName: "KF Tech Solutions",
  tagline: {
    en: "Software that fits how your business works",
    ar: "برمجيات تناسب طريقة عمل شركتك",
    de: "Software, die zu Ihrer Arbeitsweise passt",
    fr: "Des logiciels adaptés à votre façon de travailler",
  },
  brandColors: ["#FF6A00", "#FF0080", "#9B5DE5", "#0A0A0D"],
  languages: [
    { code: "en", label: "English", enabled: true },
    { code: "ar", label: "العربية", enabled: true },
    { code: "de", label: "Deutsch", enabled: true },
    { code: "fr", label: "Français", enabled: true },
  ],
  defaultLanguage: "en",
  seo: { defaultTitle: "KF Tech Solutions", defaultDescription: "" },
  pixels: {},
  contact: {},
  social: {},
  brand: {
    alternateNames: { en: [], ar: [], de: [], fr: [] },
    foundingDate: "",
    founderProfiles: [],
    profiles: [],
    notAffiliatedWith: [],
  },
  updatedAt: new Date().toISOString(),
};

export const repos = {
  leads: new MongoRepository<Lead>(LeadModel) as Repository<Lead>,
  media: new MongoRepository<MediaItem>(MediaModel) as Repository<MediaItem>,
  adminUsers: new AdminUserRepository(),
  content: contentRepos,
  settings: new MongoSingletonRepository<SiteSettings>(
    SettingsModel,
    defaultSettings
  ) as SingletonRepository<SiteSettings>,
  chat: new ChatRepository(),
  analytics: new AnalyticsRepository(),
  seo: new SeoRepository(),
  translations: new TranslationRepository(),
  visitors: new VisitorRepository(),
  consent: new ConsentRepository(),
  contacts: new ContactRepository(),
  notifications: new NotificationRepository(),
  crmSettings: new CrmSettingsRepository(),
  quotes: new QuoteRepository(),
  bookings: new BookingRepository(),
  subscribers: new SubscriberRepository(),
  demos: new DemoRepository(),
  reelLikes: new ReelLikeRepository(),
  articleImports: new ArticleImportRepository(),
  articleTranslations: new ArticleTranslationRepository(),
  ads: new AdsRepository(),
};
