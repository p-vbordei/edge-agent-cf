export type SwarmRole = 'planner' | 'researcher' | 'coder' | 'reviewer' | 'crawler';

export const SWARM_ROLES: SwarmRole[] = ['planner', 'researcher', 'coder', 'reviewer', 'crawler'];

export function isSwarmRole(value: unknown): value is SwarmRole {
  return typeof value === 'string' && (SWARM_ROLES as string[]).includes(value);
}

export interface SwarmTask {
  role: SwarmRole;
  task: string;
  context?: string;
}

export interface SwarmResult {
  role: SwarmRole;
  success: boolean;
  durationMs: number;
  data: string;
  error?: string;
}

export interface SwarmReport {
  totalTasks: number;
  completedTasks: number;
  totalDurationMs: number;
  results: SwarmResult[];
}

export interface SwarmCallbacks {
  runRole: (role: SwarmRole, prompt: string) => Promise<string>;
  fetchPage: (url: string) => Promise<string>;
}

const ROLE_PROMPTS: Record<SwarmRole, string> = {
  planner:
    'You are the Planner of the Edge Agent agent swarm. Decompose the goal below into a short numbered plan. ' +
    'Each step names the swarm role best suited for it (researcher, crawler, coder, reviewer) and the expected output. ' +
    'Keep it under 8 steps. Reply with the plan only.',
  researcher:
    'You are the Researcher of the Edge Agent agent swarm. Analyze the topic below using the provided context. ' +
    'Reply with: executive summary (2-3 sentences), key findings (bullets), recommended actions (bullets). ' +
    'Be concrete and skip generic filler.',
  coder:
    'You are the Coder of the Edge Agent agent swarm, expert in TypeScript and Cloudflare Workers. ' +
    'Write clean, complete, strictly typed code for the task below. No omitted sections. ' +
    'End with a one-paragraph explanation of what the code does.',
  reviewer:
    'You are the Reviewer of the Edge Agent agent swarm, a senior security and cloud architect. ' +
    'Evaluate the code below for security, performance and maintainability. ' +
    'Reply with: verdict PASS/FAIL, score 0-100, issues found (severity + message), concrete suggestions.',
  crawler:
    'You are the Crawler of the Edge Agent agent swarm. From the page contents below, extract the facts ' +
    'relevant to the stated target. Reply with structured findings and the source URLs they came from.',
};

export function rolePromptFor(role: SwarmRole, task: string, context?: string): string {
  const base = ROLE_PROMPTS[role];
  const ctx = context && context.trim() !== '' ? `\n\nContext:\n${context.slice(0, 6000)}` : '';
  return `${base}\n\nTask:\n${task}${ctx}`;
}

function extractLinks(markdown: string): string[] {
  const links = new Set<string>();
  const mdLinks = markdown.matchAll(/\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/g);
  for (const match of mdLinks) links.add(match[1]);
  const bareUrls = markdown.matchAll(/(?<!\()https?:\/\/[^\s)\]"']+/g);
  for (const match of bareUrls) links.add(match[0].replace(/[.,;:!?]+$/, ''));
  return [...links];
}

function sameOrigin(url: string, base: string): boolean {
  try {
    return new URL(url).origin === new URL(base).origin;
  } catch {
    return false;
  }
}

const CRAWL_MAX_PAGES = 5;
const CRAWL_PAGE_LIMIT = 4000;

export class SwarmCoordinator {
  private readonly callbacks: SwarmCallbacks;

  constructor(callbacks: SwarmCallbacks) {
    this.callbacks = callbacks;
  }

  async dispatch(task: SwarmTask): Promise<SwarmResult> {
    const started = Date.now();
    try {
      const clean = task.task.trim();
      if (clean === '') throw new Error('empty task');
      const data = task.role === 'crawler'
        ? await this.runCrawler(clean)
        : await this.callbacks.runRole(task.role, rolePromptFor(task.role, clean, task.context));
      return { role: task.role, success: true, durationMs: Date.now() - started, data };
    } catch (error) {
      return {
        role: task.role,
        success: false,
        durationMs: Date.now() - started,
        data: '',
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async coordinate(tasks: SwarmTask[]): Promise<SwarmReport> {
    const started = Date.now();
    const settled = await Promise.allSettled(tasks.map(task => this.dispatch(task)));
    const results: SwarmResult[] = settled.map((entry, index) => {
      if (entry.status === 'fulfilled') return entry.value;
      return {
        role: tasks[index].role,
        success: false,
        durationMs: 0,
        data: '',
        error: entry.reason instanceof Error ? entry.reason.message : String(entry.reason),
      };
    });
    return {
      totalTasks: tasks.length,
      completedTasks: results.filter(result => result.success).length,
      totalDurationMs: Date.now() - started,
      results,
    };
  }

  private async runCrawler(startUrl: string): Promise<string> {
    if (!startUrl.startsWith('http://') && !startUrl.startsWith('https://')) {
      throw new Error('crawler needs an absolute http(s) URL');
    }
    const visited = new Set<string>();
    const pages: string[] = [];
    const queue: string[] = [startUrl];
    while (queue.length > 0 && pages.length < CRAWL_MAX_PAGES) {
      const url = queue.shift() as string;
      if (visited.has(url)) continue;
      visited.add(url);
      try {
        const content = await this.callbacks.fetchPage(url);
        pages.push(`--- Source: ${url}\n${content.slice(0, CRAWL_PAGE_LIMIT)}`);
        if (pages.length < CRAWL_MAX_PAGES) {
          for (const link of extractLinks(content)) {
            if (!visited.has(link) && sameOrigin(link, startUrl) && queue.length + pages.length < CRAWL_MAX_PAGES + 2) {
              queue.push(link);
            }
          }
        }
      } catch {
        pages.push(`--- Source: ${url}\n(fetch failed)`);
      }
    }
    if (pages.length === 0) throw new Error('crawler fetched no pages');
    return this.callbacks.runRole(
      'crawler',
      `${ROLE_PROMPTS.crawler}\n\nTarget: ${startUrl}\n\nPages:\n${pages.join('\n\n').slice(0, 12000)}`,
    );
  }
}
