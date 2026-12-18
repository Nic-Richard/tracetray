import type {
  Account, AccountDeletionStatus, AnalysisPermit, AnalysisRun, AskAnswer, AskTurn, AttentionProfile, BugCategory, ChangeComparison, Config, Device, EmailList, EmailPrefs, ClickSeen, FormSeen, Finding, Goal, GoalInput, GoalList, PathFunnel, GoalRates, GoalTrend, GroupMembers, GroupRoutes, Journey, SiteFlow, MemberSort, PageChange, PageGroups, PageSummary, RecentSession, Site, SiteDeleted,
  SitesResponse, Stats, Timeseries, Trace, UsageResponse, UxTrends, VisitorField, Win, FindingReference, ChangeFinding
} from "./types";
import type { GroupShifts } from "./shifts";

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly body: Record<string, unknown> = {}) {
    super(message);
  }
}

export interface ApiOptions {
  /** Empty for the same origin as the dashboard; the app passes https://tracetray.com. */
  baseUrl?: string;
  getToken: () => Promise<string | null>;
}

type Query = Record<string, string | number | null | undefined>;

export function createApi({ baseUrl = "", getToken }: ApiOptions) {
  async function request<T>(method: string, path: string, { query, body, siteKey, raw = false }: { query?: Query; body?: unknown; siteKey?: string | null; raw?: boolean } = {}): Promise<T> {
    const params = new URLSearchParams();
    if (siteKey) params.set("site_key", siteKey);
    for (const [key, value] of Object.entries(query || {})) {
      if (value !== null && value !== undefined && value !== "") params.set(key, String(value));
    }
    const token = await getToken();
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers["Content-Type"] = "application/json";

    let response: Response;
    try {
      response = await fetch(`${baseUrl}${path}${params.size ? `?${params}` : ""}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body)
      });
    } catch {
      throw new ApiError("couldn't reach TraceTray, check your connection", 0);
    }
    if (raw) {
      if (response.ok) return { blob: await response.blob(), filename: /filename="([^"]+)"/.exec(response.headers.get("Content-Disposition") || "")?.[1] || "tracetray.csv" } as T;
    }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new ApiError(String(data.error || `request failed (${response.status})`), response.status, data);
    return data as T;
  }

  return {
    config: () => request<Config>("GET", "/api/config"),
    account: () => request<Account>("POST", "/api/account"),
    accountDeletion: () => request<AccountDeletionStatus>("GET", "/api/account-deletion"),
    deleteAccount: (confirmation: string) => request<AccountDeletionStatus>("POST", "/api/account-deletion", { body: { confirmation } }),
    usage: () => request<UsageResponse>("GET", "/api/usage"),
    emailPrefs: () => request<EmailPrefs>("GET", "/api/email-prefs"),
    setEmailPrefs: (prefs: Partial<Record<EmailList, boolean>>) => request<{ updated: number }>("PATCH", "/api/email-prefs", { body: prefs }),

    sites: () => request<SitesResponse>("GET", "/api/sites"),
    createSite: (name: string, url?: string) => request<SitesResponse & { site: Site }>("POST", "/api/sites", { body: { name, url } }),
    renameSite: (key: string, name: string) => request<SitesResponse & { site: Site }>("PATCH", `/api/sites/${encodeURIComponent(key)}`, { body: { name } }),
    deleteSite: (key: string) => request<SiteDeleted>("DELETE", `/api/sites/${encodeURIComponent(key)}`),

    pages: (siteKey: string, options: { daily?: boolean } = {}) => request<PageSummary[]>("GET", "/api/pages", { siteKey, query: { daily: options.daily ? "1" : undefined } }),
    resetPage: (siteKey: string, page: string) => request<{ deleted_sessions: number }>("POST", "/api/pages/reset", { siteKey, body: { page } }),
    stats: (siteKey: string, page: string) => request<Stats>("GET", "/api/stats", { siteKey, query: { page } }),
    timeseries: (siteKey: string, page?: string | null, days = 14, goal?: string) => request<Timeseries>("GET", "/api/sessions/timeseries", { siteKey, query: { page, days, goal } }),
    uxTrends: (siteKey: string, page: string, weeks = 8) => request<UxTrends>("GET", "/api/ux-trends", { siteKey, query: { page, weeks } }),
    pageChanges: (siteKey: string, page: string) => request<PageChange[]>("GET", "/api/page-changes", { siteKey, query: { page } }),
    changeFinding: (siteKey: string, page: string, source: FindingReference) => request<ChangeFinding>("GET", "/api/change-finding", { siteKey, query: { page, ...source } }),
    addPageChange: (siteKey: string, change: { page: string; day: string; note: string; source?: FindingReference }) => request<PageChange>("POST", "/api/page-changes", { siteKey, body: change }),
    deletePageChange: (siteKey: string, id: string) => request<{ deleted: boolean }>("DELETE", `/api/page-changes/${encodeURIComponent(id)}`, { siteKey }),
    exportCsv: (siteKey: string, kind: "daily" | "groups", days?: number) =>
      request<{ blob: Blob; filename: string }>("GET", `/api/export/${kind}`, { siteKey, query: { days }, raw: true }),
    goals: (siteKey: string) => request<GoalList>("GET", "/api/goals", { siteKey }),
    addGoal: (siteKey: string, goal: GoalInput) => request<Goal>("POST", "/api/goals", { siteKey, body: goal }),
    editGoal: (siteKey: string, id: string, goal: Partial<GoalInput>) => request<Goal>("PATCH", `/api/goals/${encodeURIComponent(id)}`, { siteKey, body: goal }),
    pageSections: (siteKey: string, page: string) => request<{ sections: string[] }>("GET", "/api/page-sections", { siteKey, query: { page } }),
    removeGoal: (siteKey: string, id: string) => request<{ deleted: boolean }>("DELETE", `/api/goals/${encodeURIComponent(id)}`, { siteKey }),
    setMainGoal: (siteKey: string, page: string, goal: string | null) => request<{ page: string; goal: string | null }>("PUT", "/api/main-goal", { siteKey, body: { page, goal } }),
    goalRates: (siteKey: string, page: string, days: 7 | 30 | 90 = 30) => request<GoalRates>("GET", "/api/goal-rates", { siteKey, query: { page, days } }),
    forms: (siteKey: string) => request<FormSeen[]>("GET", "/api/forms", { siteKey }),
    clicks: (siteKey: string) => request<ClickSeen[]>("GET", "/api/clicks", { siteKey }),
    paths: (siteKey: string, days: 7 | 30 | 90 = 30) => request<{ paths: PathFunnel[]; cap: number }>("GET", "/api/paths", { siteKey, query: { days } }),
    addPath: (siteKey: string, path: { name: string; steps: string[] }) => request<{ id: string }>("POST", "/api/paths", { siteKey, body: path }),
    removePath: (siteKey: string, id: string) => request<{ deleted: boolean }>("DELETE", `/api/paths/${encodeURIComponent(id)}`, { siteKey }),
    goalTrend: (siteKey: string, page: string) => request<GoalTrend>("GET", "/api/goal-trend", { siteKey, query: { page } }),
    wins: (siteKey: string) => request<Win[]>("GET", "/api/wins", { siteKey }),
    compare: (siteKey: string, page: string, day: string, change?: string) => request<ChangeComparison>("GET", "/api/compare", { siteKey, query: { page, day, change } }),
    recentSessions: (siteKey: string, limit = 50, period?: { from: string; to: string; device: Device | null }) => request<RecentSession[]>("GET", "/api/sessions/recent", { siteKey, query: { limit, ...period } }),
    journey: (siteKey: string, period?: { from: string; to: string; device: Device | null }) => request<Journey>("GET", "/api/journey", { siteKey, query: { ...period } }),
    worthALook: (siteKey: string) => request<{ findings: Finding[] }>("GET", "/api/worth-a-look", { siteKey }),
    flow: (siteKey: string, from: string, to: string, device: Device | null) => request<SiteFlow>("GET", "/api/flow", { siteKey, query: { from, to, device } }),
    attention: (siteKey: string, page?: string | null) => request<AttentionProfile>("GET", "/api/attention-profile", { siteKey, query: { page } }),
    trace: (siteKey: string, page: string, device: Device, group?: number | null) => request<{ trace: Trace | null }>("GET", "/api/trace", { siteKey, query: { page, device, group } }),
    visitorField: (siteKey: string, page: string, device: Device) => request<VisitorField>("GET", "/api/visitor-field", { siteKey, query: { page, device } }),
    groupRoutes: (siteKey: string, page: string, device: Device) => request<{ routes: GroupRoutes | null }>("GET", "/api/group-routes", { siteKey, query: { page, device } }),
    groupShifts: (siteKey: string, page: string) => request<GroupShifts>("GET", "/api/group-shifts", { siteKey, query: { page } }),
    pageShot: (siteKey: string, page: string, device: "desktop" | "mobile", takenAt: string) => request<{ blob: Blob }>("GET", "/api/page-shot", { siteKey, query: { page, device, v: takenAt }, raw: true }),

    pageGroups: (siteKey: string) => request<PageGroups>("GET", "/api/page-groups", { siteKey }),
    savePageGroups: (siteKey: string, rules: string[]) => request<{ rules: string[]; regrouping: boolean }>("PUT", "/api/page-groups", { siteKey, body: { rules } }),
    groupMembers: (siteKey: string, page: string, options: { q?: string; sort?: MemberSort; offset?: number; limit?: number; days?: 7 | 30 | 90 | null; from?: string; to?: string } = {}) =>
      request<GroupMembers>("GET", "/api/pages/members", { siteKey, query: { page, ...options } }),

    analysisPermit: (siteKey: string, scope: "page" | "all", pageCount = 1) =>
      request<AnalysisPermit>("POST", "/api/analysis-permit", { siteKey, body: { scope, page_count: pageCount } }),
    runAnalysis: (siteKey: string, permitToken: string, page: string | null) =>
      request<AnalysisRun>("POST", "/api/run-analysis", { body: { site_key: siteKey, permit_token: permitToken, page } }),

    ask: (siteKey: string, question: string, history: AskTurn[], page?: string | null) => request<AskAnswer>("POST", "/api/ask", { siteKey, body: { question, history, page } }),

    reportBug: (siteKey: string, report: { category: BugCategory; description: string; dashboard_section?: string; page_url?: string }) =>
      request<{ id: string; created_at: string }>("POST", "/api/bug-reports", { siteKey, body: report }),
    checkout: (plan: "starter" | "pro" | "ultra", interval: "month" | "year" = "month") => request<{ url: string }>("POST", "/api/create-checkout-session", { body: { plan, interval } }),
    skipTrialOffer: () => request<{ ok: boolean }>("POST", "/api/trial-offer/skip"),
    billingPortal: () => request<{ url: string }>("POST", "/api/billing-portal")
  };
}

export type Api = ReturnType<typeof createApi>;
