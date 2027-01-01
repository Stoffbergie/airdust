type PlistValue = string | number | boolean | ReadonlyArray<PlistValue> | PlistDict;
interface PlistDict {
  readonly [key: string]: PlistValue;
}

const ENTITIES: Readonly<Record<string, string>> = { "&": "&amp;", "<": "&lt;", ">": "&gt;" };
/** Stands in a text where the outcome of another step goes. */
const PLACE = "\uFFFC";

function escapeXml(text: string): string {
  return text.replace(/[&<>]/g, (sign) => ENTITIES[sign] ?? sign);
}

function toXml(value: PlistValue): string {
  if (typeof value === "string") return `<string>${escapeXml(value)}</string>`;
  if (typeof value === "number") return `<integer>${String(value)}</integer>`;
  if (typeof value === "boolean") return value ? "<true/>" : "<false/>";
  if (Array.isArray(value)) return `<array>${value.map(toXml).join("")}</array>`;
  const entries = Object.entries(value as PlistDict);
  return `<dict>${entries.map(([key, entry]) => `<key>${escapeXml(key)}</key>${toXml(entry)}`).join("")}</dict>`;
}

function stepId(step: number): string {
  return `A18D0057-0000-4000-8000-${String(step).padStart(12, "0")}`;
}

function outcomeOf(step: number, name: string): PlistDict {
  return { Type: "ActionOutput", OutputUUID: stepId(step), OutputName: name };
}

function asInput(value: PlistDict): PlistDict {
  return { Value: value, WFSerializationType: "WFTextTokenAttachment" };
}

function asText(value: PlistDict): PlistDict {
  return {
    Value: { string: PLACE, attachmentsByRange: { "{0, 1}": value } },
    WFSerializationType: "WFTextTokenString",
  };
}

function buildStep(identifier: string, parameters: PlistDict): PlistDict {
  return {
    WFWorkflowActionIdentifier: `is.workflow.actions.${identifier}`,
    WFWorkflowActionParameters: parameters,
  };
}

/** Takes one entry of what the shortcut was given, as text. */
function buildEntrySteps(step: number, key: string): ReadonlyArray<PlistDict> {
  return [
    buildStep("getvalueforkey", {
      UUID: stepId(step),
      WFGetDictionaryValueType: "Value",
      WFDictionaryKey: key,
      WFInput: asInput(outcomeOf(1, "Dictionary")),
    }),
    buildStep("gettext", {
      UUID: stepId(step + 1),
      WFTextActionText: asText(outcomeOf(step, "Dictionary Value")),
    }),
  ];
}

/**
 * The shortcut that sends a message with WhatsApp. It is given who gets it and the text as JSON,
 * and hands both to WhatsApp's own Send Message action.
 */
export function buildSendShortcut(): string {
  const steps = [
    buildStep("detect.dictionary", {
      UUID: stepId(1),
      WFInput: asInput({ Type: "ExtensionInput" }),
    }),
    ...buildEntrySteps(2, "to"),
    ...buildEntrySteps(4, "text"),
    buildStep("sendmessage", {
      UUID: stepId(6),
      IntentAppDefinition: {
        BundleIdentifier: "net.whatsapp.WhatsApp",
        Name: "WhatsApp",
        TeamIdentifier: "57T9237FN3",
      },
      ShowWhenRun: false,
      WFSendMessageActionRecipients: asInput(outcomeOf(3, "Text")),
      WFSendMessageContent: asText(outcomeOf(5, "Text")),
    }),
  ];
  const workflow: PlistDict = {
    WFWorkflowActions: steps,
    WFWorkflowClientVersion: "2607.0.0",
    WFWorkflowMinimumClientVersion: 900,
    WFWorkflowMinimumClientVersionString: "900",
    WFWorkflowIcon: { WFWorkflowIconStartColor: 4_292_093_695, WFWorkflowIconGlyphNumber: 59_511 },
    WFWorkflowImportQuestions: [],
    WFWorkflowInputContentItemClasses: [
      "WFStringContentItem",
      "WFGenericFileContentItem",
      "WFDictionaryContentItem",
    ],
    WFWorkflowOutputContentItemClasses: [],
    WFWorkflowHasShortcutInputVariables: true,
    WFWorkflowHasOutputFallback: false,
    WFWorkflowTypes: [],
    WFQuickActionSurfaces: [],
  };
  return `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0">${toXml(workflow)}</plist>\n`;
}
