import { z } from "npm:zod@4.3.6";

// @dougschaefer/writing-voice
//
// Profiles, references and standalone anti-patterns have independent histories.
// The schema below is intentionally flat and string-heavy for the big fields
// (voiceIdentity, proseRules, positioningFramework) because voice definitions
// are prose, not structured data, and forcing them into nested objects would
// just make them harder to write and harder to read without adding any
// validation value. The structured fields (tiers, audiences, documentTypes,
// antiPatterns) earn their schemas because they're enumerable and the AI
// needs to be able to index into them by name.

const Policy = z.object({
  verbosity: z.enum(["concise", "balanced", "expansive"]).optional(),
  editing: z.enum(["light", "standard", "tight"]).optional(),
  maxWords: z.number().int().positive().optional(),
  headings: z.enum(["avoid", "when-useful"]).optional(),
  lists: z.enum(["avoid", "when-useful"]).optional(),
}).strict();
const Economy = z.object({
  defaults: Policy.optional(),
  conversation: Policy.optional(),
  document: Policy.optional(),
}).strict();
const ReviewInput = z.object({
  draft: z.string().trim().min(1),
  mode: z.enum(["conversation", "document"]),
  references: z.array(z.string().min(1)).default([]),
  tier: z.string().optional(),
  documentType: z.string().optional(),
  audience: z.string().optional(),
  intent: z.string().optional(),
});
const words = (s: string) =>
  s.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) ?? [];
function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const i = Math.floor(sorted.length / 2);
  return !sorted.length
    ? 0
    : sorted.length % 2
    ? sorted[i]
    : (sorted[i - 1] + sorted[i]) / 2;
}
export function measure(text: string) {
  const blocks = text.replace(/\r/g, "").replace(/^```[^]*?^```.*$/gm, "")
    .split(/\n\s*\n/);
  const paragraphs: number[] = [], lengths: number[] = [];
  let headings = 0, bullets = 0, duplicates = 0;
  const seen = new Set<string>();
  const segmenter = new Intl.Segmenter("en", { granularity: "sentence" });
  for (const block of blocks) {
    const lines = block.split("\n").filter((line) => {
      if (/^\s*#{1,6}\s/.test(line)) {
        headings++;
        return false;
      }
      if (/^\s*(?:[-*+]|\d+[.)])\s/.test(line)) bullets++;
      return true;
    });
    const body = lines.join("\n");
    const count = words(body).length;
    if (count) paragraphs.push(count);
    for (const { segment } of segmenter.segment(body)) {
      const tokens = words(segment.toLowerCase());
      if (!tokens.length) continue;
      lengths.push(tokens.length);
      const key = tokens.join(" ");
      if (tokens.length >= 4 && seen.has(key)) duplicates++;
      seen.add(key);
    }
  }
  const total = paragraphs.reduce((a, b) => a + b, 0);
  const mean = total / (lengths.length || 1);
  return {
    words: total,
    sentences: lengths.length,
    paragraphs: paragraphs.length,
    medianSentenceWords: median(lengths),
    medianParagraphWords: median(paragraphs),
    sentenceStdDev: Math.round(
      Math.sqrt(
        lengths.reduce((sum, n) => sum + (n - mean) ** 2, 0) /
          (lengths.length || 1),
      ) * 10,
    ) / 10,
    headings,
    bullets,
    duplicates,
  };
}
const Stats = z.object({
  words: z.number(),
  sentences: z.number(),
  paragraphs: z.number(),
  medianSentenceWords: z.number(),
  medianParagraphWords: z.number(),
  sentenceStdDev: z.number(),
  headings: z.number(),
  bullets: z.number(),
  duplicates: z.number(),
});
const Result = z.object({
  mode: ReviewInput.shape.mode,
  policy: Policy,
  draft: Stats,
  samples: z.array(z.object({ name: z.string(), stats: Stats })),
  findings: z.array(z.string()),
});

const TierSchema = z.object({
  editorialPolicy: Policy.optional(),
  name: z.string(),
  description: z.string(),
  register: z.string().optional(),
}).passthrough();

const AudienceSchema = z.object({
  editorialPolicy: Policy.optional(),
  name: z.string(),
  readingFor: z.string(),
  depthLevel: z.string(),
  guidance: z.string(),
}).passthrough();

const DocumentTypeSchema = z.object({
  editorialPolicy: Policy.optional(),
  name: z.string(),
  defaultTier: z.string(),
  structure: z.string(),
}).passthrough();

// Anti-patterns are wrong/right pairs. These turn out to be more effective than
// abstract rules about tone and style, because the AI can pattern-match against
// concrete examples of what not to do. If you only populate one section of the
// voice profile, make it this one.
const AntiPatternSchema = z.object({
  name: z.string(),
  description: z.string(),
  wrong: z.string(),
  right: z.string(),
  explanation: z.string(),
}).passthrough();

const ReferenceMetadata = z.object({
  sampleLines: z.object({
    start: z.number().int().positive(),
    end: z.number().int().positive(),
  }).strict().optional(),
  authorship: z.string().optional(),
  sourceType: z.string().optional(),
  tier: z.string().optional(),
  audience: z.string().optional(),
  intent: z.string().optional(),
  approved: z.boolean().optional(),
  referencePriority: z.enum(["low", "normal", "high"]).optional(),
}).strict();

const VoiceGlobalArgsSchema = z.object({
  editorialEconomy: Economy.optional(),
  organizationName: z.string().optional(),
  individualName: z.string().optional(),
  voiceIdentity: z.string(),
  tiers: z.array(TierSchema),
  proseRules: z.string(),
  positioningFramework: z.string().optional(),
  documentTypes: z.array(DocumentTypeSchema),
  audiences: z.array(AudienceSchema),
  antiPatterns: z.array(AntiPatternSchema).optional().default([]),
  killList: z.array(z.string()).optional().default([]),
});

const VoiceProfileSchema = z.object({
  editorialEconomy: Economy.optional(),
  organizationName: z.string().optional(),
  individualName: z.string().optional(),
  voiceIdentity: z.string(),
  tiers: z.array(TierSchema),
  proseRules: z.string(),
  positioningFramework: z.string().optional(),
  documentTypes: z.array(DocumentTypeSchema),
  audiences: z.array(AudienceSchema),
  antiPatterns: z.array(AntiPatternSchema),
  killList: z.array(z.string()),
}).passthrough();

/**
 * `@dougschaefer/writing-voice` model — captures an author's or organization's
 * documented writing voice as a structured, queryable profile.
 * The profile encodes tone tiers, target audiences, document-type
 * templates, anti-patterns, and a kill list of banned terms. Get
 * returns the full profile for use as upstream context to any
 * AI-generation step. Reference document handling allows
 * pattern-matched lookups for canonical examples (proposals, SOWs,
 * incident reports) so generated documents inherit not just the
 * tone but the structural conventions of past good work.
 */
export const model = {
  type: "@dougschaefer/writing-voice",
  version: "2026.12.28.2",
  globalArguments: VoiceGlobalArgsSchema,
  resources: {
    review: {
      description: "Editorial review metrics",
      schema: Result,
      lifetime: "infinite",
      garbageCollection: 3,
    },
    profile: {
      description: "Voice profile",
      schema: VoiceProfileSchema,
      lifetime: "infinite",
      garbageCollection: 5,
    },
    // Reference docs get their own resource spec because they version
    // independently from the profile. You might update the voice identity
    // weekly but your reference examples are stable for months, and you don't
    // want a profile update to cycle out a perfectly good writing sample.
    reference: {
      description: "Reference document for voice pattern-matching",
      schema: z.object({
        name: z.string(),
        content: z.string(),
        metadata: ReferenceMetadata.optional(),
      }).passthrough(),
      lifetime: "infinite",
      garbageCollection: 3,
    },
    // Anti-patterns live in their own resource so they can accumulate
    // independently of both the profile and reference docs.
    "anti-pattern": {
      description:
        "Stored anti-pattern (wrong/right pair) for voice enforcement",
      schema: AntiPatternSchema,
      lifetime: "infinite",
      garbageCollection: 3,
    },
  },
  methods: {
    "review": {
      description:
        "Measure a draft against selected references and return editorial guidance.",
      arguments: ReviewInput,
      execute: async (args: z.infer<typeof ReviewInput>, context: {
        globalArgs: z.infer<typeof VoiceGlobalArgsSchema>;
        readResource: (name: string) => Promise<unknown>;
        writeResource: (
          s: string,
          n: string,
          d: Record<string, unknown>,
        ) => Promise<unknown>;
      }) => {
        const g = context.globalArgs;
        const doc = g.documentTypes.find((d) => d.name === args.documentType);
        const tier = args.tier || doc?.defaultTier;
        if (args.documentType && !doc) throw Error("Unknown document type");
        if (tier && !g.tiers.some((t) => t.name === tier)) {
          throw Error("Unknown tier");
        }
        if (
          args.audience && !g.audiences.some((a) => a.name === args.audience)
        ) throw Error("Unknown audience");
        const policy = {
          ...g.editorialEconomy?.defaults,
          ...g.editorialEconomy?.[args.mode],
          ...g.tiers.find((t) => t.name === tier)?.editorialPolicy,
          ...doc?.editorialPolicy,
          ...g.audiences.find((a) => a.name === args.audience)?.editorialPolicy,
        };
        const draft = measure(args.draft);
        const samples = [];
        const findings: string[] = [];
        for (const name of new Set(args.references)) {
          const raw = await context.readResource("reference-" + name);
          const ref = z.object({
            content: z.string(),
            metadata: ReferenceMetadata.optional(),
          }).parse(raw);
          const m = ref.metadata;
          if (
            m?.approved === false || (m?.tier && m.tier !== tier) ||
            (m?.audience && m.audience !== args.audience) ||
            (m?.intent && m.intent !== args.intent)
          ) continue;
          const span = m?.sampleLines;
          const lines = ref.content.split(/\r?\n/);
          if (span && (span.start > span.end || span.end > lines.length)) {
            throw Error("Invalid sample line range for " + name);
          }
          const stats = measure(
            span
              ? lines.slice(span.start - 1, span.end).join("\n")
              : ref.content,
          );
          if (stats.words) samples.push({ name, stats });
        }
        if (policy.maxWords && draft.words > policy.maxWords) {
          findings.push(
            "Over word budget by " + (draft.words - policy.maxWords),
          );
        }
        if (policy.headings === "avoid" && draft.headings) {
          findings.push("Review headings");
        }
        if (policy.lists === "avoid" && draft.bullets) {
          findings.push("Review lists");
        }
        if (draft.duplicates) {
          findings.push("Check repeated sentences for intentional emphasis");
        }
        if (samples.length) {
          for (
            const key of [
              "medianSentenceWords",
              "medianParagraphWords",
            ] as const
          ) {
            const typical = median(samples.map((s) => s.stats[key]));
            if (typical && draft[key]) {
              findings.push(
                key + ": " + draft[key] + " vs sample median " + typical +
                  " (descriptive only)",
              );
            }
          }
        }
        const result = Result.parse({
          mode: args.mode,
          policy,
          draft,
          samples,
          findings,
        });
        return {
          dataHandles: [
            await context.writeResource("review", "editorial-review", result),
          ],
        };
      },
    },

    // Writes the entire voice profile to a versioned resource. Run this after
    // editing globalArguments so the companion skill can pull structured data
    // instead of parsing YAML at runtime.
    get: {
      description: "Retrieve the full voice profile",
      arguments: z.object({}),
      execute: async (
        _args: Record<string, never>,
        context: {
          globalArgs: z.infer<typeof VoiceGlobalArgsSchema>;
          logger: { info: (m: string, v?: Record<string, unknown>) => void };
          writeResource: (
            s: string,
            n: string,
            d: Record<string, unknown>,
          ) => Promise<unknown>;
        },
      ) => {
        const g = context.globalArgs;
        context.logger.info("Retrieving voice profile");
        const handle = await context.writeResource(
          "profile",
          "voice-profile",
          VoiceGlobalArgsSchema.parse(g),
        );
        return { dataHandles: [handle] };
      },
    },
    // Stores a writing example as a versioned data artifact. The content field
    // is markdown: paste in a real excerpt from your best work, then add
    // annotations explaining what makes it work and why the AI should
    // pattern-match against it. The more specific the annotations, the better
    // the output. "This sentence is good" is useless. "This sentence works
    // because it names the actual technical work rather than just claiming the
    // integration exists, so a technical reader can evaluate the claim" is
    // what actually moves the needle.
    "add-reference": {
      description:
        "Add or update a reference document for voice pattern-matching",
      arguments: z.object({
        name: z.string().describe(
          "Reference document name (e.g., example-proposal-excerpt)",
        ),
        content: z.string().describe(
          "Markdown content of the reference document",
        ),
        metadata: ReferenceMetadata.optional(),
      }),
      execute: async (
        args: {
          name: string;
          content: string;
          metadata?: z.infer<typeof ReferenceMetadata>;
        },
        context: {
          logger: {
            info: (m: string, v?: Record<string, unknown>) => void;
          };
          writeResource: (
            s: string,
            n: string,
            d: Record<string, unknown>,
          ) => Promise<unknown>;
        },
      ) => {
        context.logger.info("Adding reference document: {name}", {
          name: args.name,
        });
        const handle = await context.writeResource(
          "reference",
          `reference-${args.name}`,
          {
            name: args.name,
            content: args.content,
            ...(args.metadata && { metadata: args.metadata }),
          },
        );
        return { dataHandles: [handle] };
      },
    },
    // Stores a wrong/right anti-pattern pair as a standalone versioned
    // artifact. Anti-patterns are indexed by name so the AI can retrieve
    // them by category. Prefer this over editing globalArguments antiPatterns
    // directly when you want to add one without a full profile re-publish —
    // the resource accumulates independently and CEL can query it via
    // data.latest(<model>, "anti-pattern-<name>").attributes.
    "add-anti-pattern": {
      description:
        "Add or update an anti-pattern (wrong/right pair) for voice enforcement",
      arguments: z.object({
        name: z.string().describe(
          "Anti-pattern identifier (e.g., passive-voice, bullet-overload)",
        ),
        description: z.string().describe(
          "Short description of what this anti-pattern catches",
        ),
        wrong: z.string().describe("Example of the wrong form"),
        right: z.string().describe("Example of the correct form"),
        explanation: z.string().describe(
          "Why the wrong form fails and why the right form works",
        ),
      }),
      execute: async (
        args: {
          name: string;
          description: string;
          wrong: string;
          right: string;
          explanation: string;
        },
        context: {
          logger: {
            info: (m: string, v?: Record<string, unknown>) => void;
          };
          writeResource: (
            s: string,
            n: string,
            d: Record<string, unknown>,
          ) => Promise<unknown>;
        },
      ) => {
        context.logger.info("Adding anti-pattern: {name}", {
          name: args.name,
        });
        const handle = await context.writeResource(
          "anti-pattern",
          `anti-pattern-${args.name}`,
          {
            name: args.name,
            description: args.description,
            wrong: args.wrong,
            right: args.right,
            explanation: args.explanation,
          },
        );
        return { dataHandles: [handle] };
      },
    },
  },
};
