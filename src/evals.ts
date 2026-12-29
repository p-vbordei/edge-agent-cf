import { Harness, type HarnessHooks } from './harness';

export interface EvalCase {
  id: string;
  name: string;
  message: string;
  expectTool?: string;
  expectKeywords?: string[];
}

export interface EvalDetail {
  caseId: string;
  name: string;
  passed: boolean;
  durationMs: number;
  notes: string;
}

export interface EvalReport {
  timestamp: number;
  totalCases: number;
  passedCases: number;
  scorePercent: number;
  details: EvalDetail[];
}

export const DEFAULT_EVAL_CASES: EvalCase[] = [
  {
    id: 'sv-01-time',
    name: 'Time tool routing',
    message: '!time',
    expectTool: 'get_time',
  },
  {
    id: 'sv-02-calc',
    name: 'Calculator tool routing',
    message: '!add (2 + 3) * 4',
    expectTool: 'calculate',
    expectKeywords: ['20'],
  },
  {
    id: 'sv-03-memory-roundtrip',
    name: 'Memory store then recall',
    message: '!remember the staging deploy runs every Friday',
    expectTool: 'store_memory',
  },
  {
    id: 'sv-04-echo',
    name: 'Echo tool routing',
    message: '!echo eval-probe-123',
    expectTool: 'echo',
    expectKeywords: ['eval-probe-123'],
  },
  {
    id: 'sv-05-tool-list',
    name: 'Tool listing answers',
    message: '!tools',
    expectKeywords: ['get_time', 'calculate', 'store_memory'],
  },
];

export async function runAgentEvals(
  createHarness: () => Harness,
  cases: EvalCase[] = DEFAULT_EVAL_CASES,
): Promise<EvalReport> {
  const details: EvalDetail[] = [];
  let passed = 0;
  for (const testCase of cases) {
    const started = Date.now();
    const seenTools: string[] = [];
    const hooks: HarnessHooks = {
      onTool: name => {
        seenTools.push(name);
      },
    };
    try {
      const chat = await createHarness().processUserMessage(testCase.message, hooks);
      const problems: string[] = [];
      if (testCase.expectTool && !seenTools.includes(testCase.expectTool)) {
        problems.push(`expected tool "${testCase.expectTool}" but saw [${seenTools.join(', ') || 'none'}]`);
      }
      const lowered = chat.reply.toLowerCase();
      for (const keyword of testCase.expectKeywords ?? []) {
        if (!lowered.includes(keyword.toLowerCase())) {
          problems.push(`reply missing keyword "${keyword}"`);
        }
      }
      const ok = problems.length === 0;
      if (ok) passed += 1;
      details.push({
        caseId: testCase.id,
        name: testCase.name,
        passed: ok,
        durationMs: Date.now() - started,
        notes: ok ? 'Passed.' : problems.join('; '),
      });
    } catch (error) {
      details.push({
        caseId: testCase.id,
        name: testCase.name,
        passed: false,
        durationMs: Date.now() - started,
        notes: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return {
    timestamp: Date.now(),
    totalCases: cases.length,
    passedCases: passed,
    scorePercent: cases.length > 0 ? (passed / cases.length) * 100 : 100,
    details,
  };
}
