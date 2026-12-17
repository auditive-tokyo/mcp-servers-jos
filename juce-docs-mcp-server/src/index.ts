import {
  McpServer,
  ResourceTemplate,
} from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  fetchClassDocumentation,
  fetchClassList,
  searchClasses,
  formatClassDocumentation,
  getDocsConfigPath,
  getDocsSourceConfig,
  setDocsSourceConfig,
  setupLocalDocsFromJucePath,
} from "./juce-docs.js";

// Create an MCP server
const server = new McpServer({
  name: "JUCE Documentation Server",
  version: "1.0.0",
});

function formatDocsConfigMarkdown(
  config: Awaited<ReturnType<typeof getDocsSourceConfig>>,
): string {
  const lines: string[] = ["# JUCE Docs Source Configuration", ""];
  lines.push(
    `- Source: \`${config.source}\``,
    `- Resolved From: \`${config.resolvedFrom}\``,
    `- Config Path: \`${config.configPath}\``,
  );

  if (config.source === "local-path") {
    lines.push(
      `- Local Docs Path: \`${config.localDocsPath}\``,
      "",
      "Using local docs: all lookups stay on this machine.",
    );
  } else {
    lines.push(
      `- Base URL: \`${config.baseUrl}\``,
      "",
      "Tip: local docs are usually faster. Use `setup-local-juce-docs` with your JUCE path.",
    );
  }

  lines.push(
    "",
    "Quick switches:",
    "- `set-juce-docs-source` with `source=master`",
    "- `set-juce-docs-source` with `source=develop`",
    "- `set-juce-docs-source` with `source=custom-url` + `url`",
    "- `setup-local-juce-docs` with `jucePath`",
  );

  return lines.join("\n");
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// Resource for getting documentation for a specific class
server.registerResource(
  "class-docs",
  new ResourceTemplate("juce://class/{className}", { list: undefined }),
  {},
  async (uri, { className }) => {
    // Ensure className is a string
    const classNameStr = Array.isArray(className) ? className[0] : className;
    const doc = await fetchClassDocumentation(classNameStr);

    if (!doc) {
      return {
        contents: [
          {
            uri: uri.href,
            text: `Documentation for class '${classNameStr}' not found.`,
          },
        ],
      };
    }

    const markdown = formatClassDocumentation(doc);

    return {
      contents: [
        {
          uri: uri.href,
          text: markdown,
        },
      ],
    };
  },
);

// Resource for listing all available classes
server.registerResource("class-list", "juce://classes", {}, async (uri) => {
  const classes = await fetchClassList();
  const classLinks = classes.map((c) => `- [${c}](juce://class/${c})`).join("\n");

  return {
    contents: [
      {
        uri: uri.href,
        text: `# JUCE Classes\n\n${classLinks}`,
      },
    ],
  };
});

// Tool for searching classes
server.registerTool(
  "search-juce-classes",
  {
    // description added (Mandatory for Visual Studio support)
    description:
      "Searches for JUCE classes based on a query string. Use this to find specific components or classes in the JUCE framework.",
    inputSchema: z.object({ query: z.string() }),
  },
  async ({ query }) => {
    const results = await searchClasses(query);

    if (results.length === 0) {
      return {
        content: [
          {
            type: "text",
            text: `No classes found matching '${query}'.`,
          },
        ],
      };
    }

    const resultLinks = results.map((c) => `- [${c}](juce://class/${c})`).join("\n");
    const markdown = `# Search Results for '${query}'\n\n${resultLinks}`;

    return {
      content: [{ type: "text", text: markdown }],
    };
  },
);

// Tool for getting class documentation
server.registerTool(
  "get-juce-class-docs",
  {
    // description added (Mandatory for Visual Studio support)
    description:
      "Retrieves detailed documentation and member functions for a specific JUCE class name.",
    inputSchema: z.object({ className: z.string() }),
  },
  async ({ className }) => {
    const doc = await fetchClassDocumentation(className);

    if (!doc) {
      return {
        content: [
          {
            type: "text",
            text: `Documentation for class '${className}' not found.`,
          },
        ],
      };
    }

    const markdown = formatClassDocumentation(doc);

    return {
      content: [{ type: "text", text: markdown }],
    };
  },
);

// Tool for showing the current docs source
server.registerTool(
  "get-juce-docs-config",
  {
    description:
      "Shows the current docs source (master/develop/custom/local), where it came from, and how to switch quickly.",
    inputSchema: z.object({}),
  },
  async () => {
    const config = await getDocsSourceConfig();
    return {
      content: [{ type: "text", text: formatDocsConfigMarkdown(config) }],
    };
  },
);

// Tool for switching the docs source
server.registerTool(
  "set-juce-docs-source",
  {
    description:
      "Switch docs source to master, develop, custom URL, or local docs path. Persists to ~/.juce-docs-mcp-server/config.json (or JUCE_DOCS_CONFIG_PATH).",
    inputSchema: z.object({
      source: z.enum(["master", "develop", "custom-url", "local-path"]),
      url: z.string().optional(),
      localDocsPath: z.string().optional(),
    }),
  },
  async ({ source, url, localDocsPath }) => {
    try {
      const config = await setDocsSourceConfig({ source, url, localDocsPath });
      return {
        content: [{ type: "text", text: formatDocsConfigMarkdown(config) }],
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text",
            text:
              `Failed to set docs source: ${errorMessage(error)}\n\n` +
              `Config file: ${getDocsConfigPath()}`,
          },
        ],
      };
    }
  },
);

// Tool for configuring docs from a local JUCE checkout
server.registerTool(
  "setup-local-juce-docs",
  {
    description:
      "Configure docs from a local JUCE checkout path. Optionally generate docs if missing.",
    inputSchema: z.object({
      jucePath: z.string(),
      generateIfMissing: z.boolean().optional(),
    }),
  },
  async ({ jucePath, generateIfMissing }) => {
    try {
      const result = await setupLocalDocsFromJucePath(
        jucePath,
        generateIfMissing ?? false,
      );
      const lines = [
        "# Local JUCE Docs Setup Complete",
        "",
        `- JUCE Path: \`${jucePath}\``,
        `- Local Docs Path: \`${result.docsPath}\``,
        `- Generated Docs This Run: \`${result.generatedDocs ? "yes" : "no"}\``,
        "",
        formatDocsConfigMarkdown(result.config),
      ];
      return {
        content: [{ type: "text", text: lines.join("\n") }],
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text",
            text:
              `Failed to configure local docs: ${errorMessage(error)}\n\n` +
              "If docs are missing and you have a JUCE checkout, retry with `generateIfMissing=true`.",
          },
        ],
      };
    }
  },
);

// Prompt for exploring JUCE documentation
server.registerPrompt(
  "explore-juce",
  { argsSchema: { topic: z.string().optional() } },
  ({ topic }) => ({
    messages: [
      {
        role: "user",
        content: {
          type: "text",
          text: topic
            ? `Please help me understand the JUCE ${topic} functionality. What classes should I look at?`
            : "Please help me explore the JUCE framework. What are the main components and classes I should know about?",
        },
      },
    ],
  }),
);

// Start the server
try {
  const transport = new StdioServerTransport();
  await server.connect(transport);
} catch (error) {
  console.error("Error starting server:", error);
  process.exit(1);
}
