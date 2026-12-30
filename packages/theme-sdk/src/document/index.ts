// `@sb/theme-sdk/document`: the template document model without React — its schema, manifests,
// validation, default resolution and migrations — for the API (P3-WP2), the editor and the
// storefront runtime.
export {
  type BreakingChange,
  type BreakingChangeCode,
  breakingChanges,
  isLaterVersion,
} from './compatibility.ts';
export { contrastPartners, contrastRatio, MIN_TEXT_CONTRAST } from './contrast.ts';
export { type CssConstruct, forbiddenCss } from './custom-css.ts';
export { DEFAULT_TEMPLATE_LIMITS, type TemplateLimits } from './limits.ts';
export { checkThemePackage, type ThemePackage, type ThemePackageIssue } from './package.ts';
export {
  type BlockManifest,
  buildManifest,
  MANIFEST_VERSION,
  type PresetManifest,
  type SectionManifest,
  serializeManifest,
  type SettingsManifest,
  type ThemeManifest,
  themeTextKeys,
} from './manifest.ts';
export { type MigrateInstanceOptions, migrateInstance, type MigrationIssue } from './migrate.ts';
export {
  stylePresetPatch,
  translatePresets,
  withStylePreset,
  presetSlug,
  THEME_DEMO_TEMPLATES,
  type ThemeDemoTemplate,
} from './presets.ts';
export {
  linkKey,
  NO_REFERENCES,
  type ReferenceRequest,
  type References,
  referencesOf,
  type ResolvedBlock,
  type ResolvedSection,
  type ResolvedTemplate,
  resolveSettings,
  resolveTemplate,
  resolveThemeSettings,
  type SkippedInstance,
  usesSources,
} from './resolve.ts';
export {
  addBlock,
  addSection,
  type AddableSection,
  blockChoices,
  changeSetting,
  duplicateElement,
  duplicateRefusal,
  type ElementRef,
  moveElement,
  type Refusal,
  removeElement,
  renameElement,
  sectionChoices,
  setElementHidden,
  settingPatch,
  type StructureChange,
  type StructureDocument,
  type StructureManifest,
} from './structure.ts';
export {
  type BlockInstanceDocument,
  emptyTemplate,
  INSTANCE_KEY,
  INSTANCE_NAME_MAX,
  isTemplateKey,
  SECTION_CATEGORIES,
  SECTION_GROUPS,
  type SectionCategory,
  type SectionGroup,
  type SectionInstanceDocument,
  TEMPLATE_SCHEMA_VERSION,
  TEMPLATE_TYPES,
  type TemplateDocument,
  templateDocumentSchema,
  type TemplateKey,
  type TemplateType,
  templateTypeOf,
  type TemplateUpgrade,
  upgradeTemplate,
} from './template.ts';
export {
  pointer,
  type TemplateIssue,
  type TemplateIssueCode,
  type ValidateTemplateOptions,
  validateTemplate,
  validateThemeSettings,
} from './validate.ts';
export { catalogKeys, checkCatalogs, type MessageTree } from '../text.ts';
export type { ThemeInstanceData, ThemeMigration } from '../definitions.ts';
// The descriptors an editor renders inputs for (P3-WP4).
export type {
  ChoiceOption,
  LinkDescriptor,
  LinkedResource,
  NumberDescriptor,
  ResourceDescriptor,
  SettingDescriptor,
  SettingKind,
  TextDescriptor,
  VisibleIf,
} from '../settings.ts';
export {
  hasSources,
  isSourceValue,
  SOURCE_TYPES,
  type SourceData,
  sourceKeyOf,
  type SourceValue,
} from '../sources.ts';
export { checkValue, isResourceId, type ValueContext, type ValueProblem } from '../values.ts';
