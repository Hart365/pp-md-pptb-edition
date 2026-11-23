/**
 * @file solution.ts
 * @description Core TypeScript type definitions representing every component
 * that can appear inside a Power Platform solution ZIP file.  These types are
 * the backbone of the parser and the documentation generator.
 */

// ---------------------------------------------------------------------------
// Enumerations
// ---------------------------------------------------------------------------

/**
 * The category of a Power Platform solution component as stored in the
 * solution.xml <ComponentType> element.
 */
export enum ComponentType {
  // Data layer
  Entity = 'Entity',
  Attribute = 'Attribute',
  Relationship = 'Relationship',
  OptionSet = 'OptionSet',

  // Forms & Views
  Form = 'Form',
  SavedQuery = 'SavedQuery',          // View
  SystemForm = 'SystemForm',

  // Processes & automation
  Workflow = 'Workflow',              // Classic workflow / BPF / Power Automate
  PowerAutomateFlow = 'PowerAutomateFlow',

  // Apps
  AppModule = 'AppModule',           // Model-driven app
  CanvasApp = 'CanvasApp',           // Canvas app or Custom Page
  AIPlugin = 'AIPlugin',             // Code / AI apps

  // UI Resources
  WebResource = 'WebResource',

  // Security
  Role = 'Role',
  FieldSecurityProfile = 'FieldSecurityProfile',

  // Integration
  ConnectionReference = 'ConnectionReference',
  EnvironmentVariableDefinition = 'EnvironmentVariableDefinition',
  EnvironmentVariableValue = 'EnvironmentVariableValue',
  ServiceEndpoint = 'ServiceEndpoint',
  Connector = 'Connector',

  // Reporting
  Report = 'Report',
  Dashboard = 'Dashboard',

  // Code
  PluginAssembly = 'PluginAssembly',
  PluginStep = 'PluginStep',

  // Other
  SdkMessageProcessingStep = 'SdkMessageProcessingStep',
  Unknown = 'Unknown',
}

/**
 * The type of a Power Automate / classic workflow process.
 */
export enum ProcessCategory {
  Workflow = 'Workflow',
  Dialog = 'Dialog',
  BusinessRule = 'BusinessRule',
  Action = 'Action',
  BusinessProcessFlow = 'BusinessProcessFlow',
  CustomAction = 'CustomAction',
  PowerAutomateFlow = 'PowerAutomateFlow',
}

/**
 * The type of Power App.
 */
export enum AppType {
  ModelDriven = 'ModelDriven',
  Canvas = 'Canvas',
  CustomPage = 'CustomPage',
  CodeApp = 'CodeApp',
  AIPlugin = 'AIPlugin',
}

/**
 * The data type of an entity column/attribute.
 */
export enum AttributeType {
  String = 'String',
  Integer = 'Integer',
  Decimal = 'Decimal',
  Money = 'Money',
  Boolean = 'Boolean',
  DateTime = 'DateTime',
  Lookup = 'Lookup',
  OptionSet = 'OptionSet',
  MultiSelectOptionSet = 'MultiSelectOptionSet',
  Owner = 'Owner',
  UniqueIdentifier = 'UniqueIdentifier',
  Memo = 'Memo',
  Image = 'Image',
  File = 'File',
  Customer = 'Customer',
  PartyList = 'PartyList',
  Virtual = 'Virtual',
  BigInt = 'BigInt',
  ManagedProperty = 'ManagedProperty',
  Unknown = 'Unknown',
}

/**
 * The type of a web resource.
 */
export enum WebResourceType {
  HTML = 'HTML',
  CSS = 'CSS',
  JavaScript = 'JavaScript',
  TypeScript = 'TypeScript',
  XML = 'XML',
  PNG = 'PNG',
  JPG = 'JPG',
  GIF = 'GIF',
  XAP = 'XAP',
  XSL = 'XSL',
  ICO = 'ICO',
  SVG = 'SVG',
  Resx = 'Resx',
  Unknown = 'Unknown',
}

// ---------------------------------------------------------------------------
// Base types
// ---------------------------------------------------------------------------

/**
 * A named item with an optional description.
 */
export interface NamedItem {
  /** Unique name / schema name */
  name: string;
  /** Display / friendly name */
  displayName?: string;
  /** Description text */
  description?: string;
}

// ---------------------------------------------------------------------------
// Entity / Table layer
// ---------------------------------------------------------------------------

/**
 * An option within a choice (OptionSet) column.
 */
export interface OptionSetOption {
  /** Numeric integer value stored in Dataverse */
  value: number;
  /** Display label */
  label: string;
  /** Optional description */
  description?: string;
  /** Colour hint (hex, used in some customisations) */
  color?: string;
}

/**
 * A global or local OptionSet (Choice) definition.
 */
export interface OptionSetDefinition extends NamedItem {
  /** Dataverse schema identifier when collected through the metadata API. */
  metadataId?: string;
  /** Whether the set is global (reusable across entities) */
  isGlobal: boolean;
  /** The individual options */
  options: OptionSetOption[];
}

/**
 * A column/attribute on a Dataverse table.
 */
export interface EntityAttribute extends NamedItem {
  /** Dataverse schema identifier, used to match separately selected column components. */
  metadataId?: string;
  /** Data type of the column */
  type: AttributeType;
  /** Whether the column is required */
  required: boolean;
  /** Whether the column is auditable */
  auditing?: boolean;
  /** Max length for text fields */
  maxLength?: number;
  /** Precision for numeric fields */
  precision?: number;
  /** For Lookup columns – the target entity logical name */
  lookupTarget?: string;
  /** For OptionSet columns – inline options when not referencing global set */
  options?: OptionSetOption[];
  /** For OptionSet columns – name of the global OptionSet if referenced */
  optionSetName?: string;
  /** Whether this is a custom attribute */
  isCustom: boolean;
  /** Whether this is the primary name attribute (used as the record label) */
  isPrimaryName?: boolean;
  /** Whether auditing is enabled for this column */
  isAuditEnabled?: boolean;
  /** Whether the column is included when users run Advanced Find/queries (IsValidForAdvancedFind) */
  isValidForAdvancedFind?: boolean;
  /** Whether the column can have field-level security enabled (IsSecured) */
  isSecured?: boolean;
}

/**
 * Relationship between two Dataverse tables.
 */
export interface EntityRelationship {
  /** Dataverse relationship MetadataId (connected collection), used to match import prerequisites by ID. */
  metadataId?: string;
  /** Schema name of the relationship */
  name: string;
  /** Relationship cardinality */
  type: 'OneToMany' | 'ManyToMany' | 'ManyToOne';
  /** Logical name of the related/referenced entity */
  referencedEntity: string;
  /** Logical name of the referencing entity */
  referencingEntity: string;
  /** Attribute on the referencing entity that holds the lookup/key */
  referencingAttribute?: string;
  /** Attribute on the referenced (parent) entity of the relationship */
  referencedAttribute?: string;
  /** Delete cascade behaviour */
  cascadeDelete?: string;
  /** Assign cascade behaviour */
  cascadeAssign?: string;
  /** Reparent cascade behaviour */
  cascadeReparent?: string;
  /** Human-readable description of the relationship */
  relationshipDescription?: string;
}

/**
 * A Dataverse table (entity) with all of its metadata.
 */
export interface EntityDefinition extends NamedItem {
  /** Logical name (e.g. account, new_widget) */
  logicalName: string;
  /** Dataverse table MetadataId (connected collection) */
  metadataId?: string;
  /** Object Type Code */
  objectTypeCode?: number;
  /** Whether the entity is custom */
  isCustom: boolean;
  /** Whether the entity is activity-enabled */
  isActivity?: boolean;
  /** Whether change tracking is enabled */
  changeTracking?: boolean;
  /** Columns / attributes defined in the solution */
  attributes: EntityAttribute[];
  /** Relationships defined in the solution */
  relationships: EntityRelationship[];
  /** Keys (alternate keys) */
  keys?: string[];
  /** Owner type: User or Organization */
  ownershipType?: 'User' | 'Organization' | 'None';
  /** OData entity set name (collection endpoint) */
  entitySetName?: string;
  /** Logical name of the primary name attribute */
  primaryAttributeName?: string;
  /** Where the table metadata came from (determines which properties can be known) */
  metadataSource?: 'local' | 'dataverse';
  /** Table type: Standard, Activity, Elastic, Virtual */
  tableType?: string;
  /** Enable attachments (notes and files) */
  hasNotes?: boolean;
  /** Can be regarding of an activity ("Creating a new activity") */
  hasActivities?: boolean;
  /** Duplicate detection enabled */
  isDuplicateDetectionEnabled?: boolean;
  /** Auditing enabled on the table */
  isAuditEnabled?: boolean;
  /** Quick Create forms enabled */
  isQuickCreateEnabled?: boolean;
  /** Custom help enabled */
  entityHelpUrlEnabled?: boolean;
  /** Custom help URL */
  entityHelpUrl?: string;
  /** Long-term data retention enabled */
  isRetentionEnabled?: boolean;
  /** Rows can be an activity party ("Sending email") */
  isActivityParty?: boolean;
  /** OneNote integration enabled */
  isOneNoteIntegrationEnabled?: boolean;
  /** Mail merge enabled */
  isMailMergeEnabled?: boolean;
  /** SharePoint document management enabled */
  isDocumentManagementEnabled?: boolean;
  /** Connections enabled */
  isConnectionsEnabled?: boolean;
  /** Has a contact email address column */
  hasEmailAddresses?: boolean;
  /** Auto-create access teams */
  autoCreateAccessTeams?: boolean;
  /** Feedback enabled */
  hasFeedback?: boolean;
  /** Appear in search results (Dataverse search) */
  syncToExternalSearchIndex?: boolean;
  /** Can be taken offline */
  isAvailableOffline?: boolean;
  /** Can be added to a queue */
  isValidForQueue?: boolean;
  /** Move rows to the owner's default queue on create/assign */
  autoRouteToOwnerQueue?: boolean;
  /**
   * True when this entity was appended from Dataverse metadata to provide
   * cross-solution reference context.  It is NOT a component of the solution
   * itself and should be excluded from solution-scoped views (e.g. ERD).
   */
  enrichedFromDataverse?: boolean;
}

// ---------------------------------------------------------------------------
// Forms & Views
// ---------------------------------------------------------------------------

/**
 * A field displayed on a form.
 */
export interface FormField {
  /** Attribute logical name */
  attributeName: string;
  /** Column label shown on the form */
  label?: string;
  /** Whether the field is required on the form */
  required?: boolean;
}

/**
 * A Dataverse form (main, quick view, quick create, etc.)
 */
export interface FormDefinition extends NamedItem {
  /** Entity the form belongs to */
  entityLogicalName: string;
  /** Form type: Main, QuickView, QuickCreate, Card, etc. */
  formType: string;
  /** Fields visible on the form */
  fields: FormField[];
}

/**
 * A Dataverse view (saved query).
 */
export interface ViewDefinition extends NamedItem {
  /** Entity the view belongs to */
  entityLogicalName: string;
  /** View type: Public, System, Quick Find, etc. */
  viewType: string;
  /** Columns shown in the view */
  columns: string[];
  /** FetchXML query behind the view */
  fetchXml?: string;
}

// ---------------------------------------------------------------------------
// Processes
// ---------------------------------------------------------------------------

/**
 * A single step/action within a workflow or flow.
 */
export interface ProcessStep {
  /** Step identifier */
  id: string;
  /** Human-readable name */
  name: string;
  /** Step type: SetAttributeValue, SendEmail, CallAction, etc. */
  stepType: string;
  /** Description or notes */
  description?: string;
  /** Child steps (for composite actions) */
  children?: ProcessStep[];
  /** Dataverse tables read or written by this step (Power Automate flows) */
  referencedEntities?: string[];
}

/**
 * A Power Platform process (classic workflow, business rule, BPF,
 * Power Automate flow, custom action, etc.)
 */
export interface ProcessDefinition extends NamedItem {
  /** Schema name */
  uniqueName: string;
  /** Category of process */
  category: ProcessCategory;
  /** Primary entity the process targets */
  primaryEntity?: string;
  /** All tables referenced by the process, where discoverable */
  relatedEntities?: string[];
  /**
   * Whether the process is activated.
   * Undefined means activation status is not present in the exported solution ZIP.
   */
  isActivated?: boolean;
  /** Trigger type: OnDemand, OnCreate, OnChange, etc. */
  triggerType?: string;
  /** Attributes that trigger the process (for OnChange) */
  triggerAttributes?: string[];
  /** Process steps extracted from the XML/JSON definition */
  steps: ProcessStep[];
  /** Run-as information */
  runAs?: string;
  /** Scope: User, BusinessUnit, etc. */
  scope?: string;
  /** Raw JSON definition for Power Automate flows */
  flowDefinition?: object;
  /** Description of trigger for Power Automate flows */
  flowTrigger?: string;
  /** List of connectors used in a Power Automate flow */
  flowConnectors?: string[];
  /** Connection reference logical/display names used in a Power Automate flow */
  flowConnectionReferences?: string[];
  /** Environment variable schema/display names used in a Power Automate flow */
  flowEnvironmentVariables?: string[];
}

// ---------------------------------------------------------------------------
// Apps
// ---------------------------------------------------------------------------

/**
 * A Power App (canvas, model-driven, custom page, code app).
 */
export interface AppDefinition extends NamedItem {
  /** App type */
  appType: AppType;
  /** Unique name */
  uniqueName: string;
  /** Entities (tables) the app surfaces */
  entities?: string[];
  /** Sitemap or navigation structure (model-driven) */
  sitemapAreas?: string[];
  /** Connectors used (canvas apps) */
  connectors?: string[];
  /** Whether the app is enabled */
  isEnabled?: boolean;
  /** Version of the app (from manifest) */
  version?: string;
}

// ---------------------------------------------------------------------------
// Modern Power Platform artifacts
// ---------------------------------------------------------------------------

/** A Copilot Studio agent exported with a solution. */
export interface AgentDefinition extends NamedItem {
  /** Source path within the solution archive or Dataverse artifact identifier. */
  sourcePath: string;
  /** Agent category when available. */
  agentType?: string;
  /** Authoring language or locale. */
  language?: string;
  /** Trigger or channel configuration summary. */
  trigger?: string;
  /** Referenced connectors discovered without reading credentials. */
  connectors?: string[];
}

/** An AI model artifact exported with a solution. */
export interface AIModelDefinition extends NamedItem {
  /** Source path within the solution archive or Dataverse artifact identifier. */
  sourcePath: string;
  /** Model family or type. */
  modelType?: string;
  /** Model provider. */
  provider?: string;
  /** Model version. */
  version?: string;
  /** Deployment reference, never a credential or secret URL. */
  endpoint?: string;
}

/** A Power Automate desktop flow artifact. */
export interface DesktopFlowDefinition extends NamedItem {
  /** Source path within the solution archive or Dataverse artifact identifier. */
  sourcePath: string;
  /** Display folder when available. */
  folder?: string;
  /** Enabled state when available. */
  isEnabled?: boolean;
  /** Number of detected actions. */
  stepCount?: number;
  /** Referenced systems or connectors. */
  connectors?: string[];
}

/** A Power Platform dataflow artifact. */
export interface DataflowDefinition extends NamedItem {
  /** Source path within the solution archive or Dataverse artifact identifier. */
  sourcePath: string;
  /** Referenced systems or connectors. */
  connectors?: string[];
  /** Refresh mode or schedule summary. */
  refreshMode?: string;
}

/** A custom API artifact available from a solution ZIP. */
export interface CustomAPIDefinition extends NamedItem {
  /** Source path within the solution archive or Dataverse artifact identifier. */
  sourcePath: string;
  /** Bound Dataverse table logical name. */
  boundEntityLogicalName?: string;
  /** Whether the API is function-style. */
  isFunction?: boolean;
}

/** A mobile or offline profile artifact. */
export interface OfflineProfileDefinition extends NamedItem {
  /** Source path within the solution archive or Dataverse artifact identifier. */
  sourcePath: string;
  /** Profile category. */
  profileType?: string;
  /** Tables included in the profile. */
  entities?: string[];
}

// ---------------------------------------------------------------------------
// Web Resources
// ---------------------------------------------------------------------------

/**
 * A web resource (JavaScript, TypeScript, HTML, CSS, image, etc.)
 */
export interface WebResourceDefinition extends NamedItem {
  /** Schema name including publisher prefix */
  schemaName: string;
  /** Resource type */
  resourceType: WebResourceType;
  /** Whether this web resource is enabled for mobile clients */
  enabledForMobile?: boolean;
  /** Whether this web resource is available offline */
  availableOffline?: boolean;
  /** Raw content (decoded from base64 or plain text) */
  content?: string;
  /** Content length in bytes */
  contentLength?: number;
}

// ---------------------------------------------------------------------------
// Security
// ---------------------------------------------------------------------------

/**
 * Privilege on a security role.
 */
export interface RolePrivilege {
  /** Entity or system privilege name */
  privilegeName: string;
  /** Access level: 0=None, 1=Basic, 2=Local, 3=Deep, 4=Global */
  depth: number;
}

/**
 * A Dataverse security role.
 */
export interface SecurityRoleDefinition extends NamedItem {
  /** Role privileges */
  privileges: RolePrivilege[];
  /** Whether role is inherited by child business units */
  inherited?: boolean;
}

/**
 * Column-level security profile.
 */
export interface FieldSecurityProfileDefinition extends NamedItem {
  /** Allowed read/update/create permissions per field */
  permissions: Array<{
    attributeName: string;
    canRead: boolean;
    canUpdate: boolean;
    canCreate: boolean;
  }>;
}

// ---------------------------------------------------------------------------
// Integration
// ---------------------------------------------------------------------------

/**
 * A connection reference within a solution.
 */
export interface ConnectionReferenceDefinition extends NamedItem {
  /** Connector logical name / api name */
  connectorId: string;
  /** Connection ID if resolved */
  connectionId?: string;
  /** Display name of the connector */
  connectorDisplayName?: string;
}

/**
 * An environment variable definition.
 */
export interface EnvironmentVariableDefinition extends NamedItem {
  /** Data type: String, Number, Boolean, JSON, DataSource, Secret */
  type: string;
  /** Default value defined in the solution */
  defaultValue?: string;
  /** Whether a non-null current-value record exists; undefined when presence could not be checked. */
  hasCurrentValue?: boolean;
  /** Why current-value presence could not be established; undefined presence must not render as No. */
  currentValueError?: string;
  /** Current/override value (masked if secret) */
  currentValue?: string;
  /** Schema name */
  schemaName: string;
}

/**
 * An email template included in the solution.
 */
export interface EmailTemplateDefinition extends NamedItem {
  /** Subject line, where available */
  subject?: string;
  /** Related Dataverse table/logical entity */
  entityLogicalName?: string;
  /** Template type/category */
  templateType?: string;
  /** LCID language code */
  languageCode?: string;
  /** Dataverse columns referenced by supported template placeholders. */
  referencedFields?: Array<{ entityLogicalName: string; attributeLogicalName: string }>;
}

// ---------------------------------------------------------------------------
// Reporting
// ---------------------------------------------------------------------------

/**
 * A Power Platform / SSRS Report.
 */
export interface ReportDefinition extends NamedItem {
  /** Report file name */
  fileName?: string;
  /** Related entities */
  relatedEntities?: string[];
  /** Report category */
  category?: string;
}

/**
 * A dashboard definition.
 */
export interface DashboardDefinition extends NamedItem {
  /** Entity context (or global) */
  entityLogicalName?: string;
  /** Dashboard type: Standard, FieldService, etc. */
  dashboardType?: string;
  /** Component IDs on the dashboard */
  components: string[];
}

// ---------------------------------------------------------------------------
// Plugins
// ---------------------------------------------------------------------------

/**
 * A registered plugin step.
 */
export interface PluginStepDefinition {
  /** Step unique name */
  name: string;
  /** SDK message (Create, Update, Delete, etc.) */
  message: string;
  /** Primary entity filter */
  primaryEntity?: string;
  /** Stage: PreValidation=10, PreOperation=20, PostOperation=40 */
  stage: number;
  /** Mode: Synchronous=0, Asynchronous=1 */
  mode: number;
  /** Class handling the step */
  pluginTypeName: string;
  /** Filtering attributes (comma-separated) */
  filteringAttributes?: string;
  /** Description */
  description?: string;
}

/**
 * A plugin assembly registered in the solution.
 */
export interface PluginAssemblyDefinition extends NamedItem {
  /** Assembly file name */
  assemblyName: string;
  /** Version string */
  version?: string;
  /** Culture */
  culture?: string;
  /** Public key token */
  publicKeyToken?: string;
  /** Isolation mode: None=1, Sandbox=2 */
  isolationMode: number;
  /** Source location: Database, Disk, GAC */
  sourceType?: string;
  /** Plugin types and their steps */
  steps: PluginStepDefinition[];
}

// ---------------------------------------------------------------------------
// Dataverse-connected deep insights (optional)
// ---------------------------------------------------------------------------

/**
 * Custom API / Action metadata from Dataverse.
 */
export interface DataverseCustomApiDefinition extends NamedItem {
  /** Unique API schema name */
  uniqueName: string;
  /** Whether this API is a function (GET) rather than an action (POST) */
  isFunction: boolean;
  /** Binding model: global/entity/entitycollection */
  bindingType?: string;
  /** Visibility: private/internal vs public */
  isPrivate?: boolean;
  /** Allowed custom processing step type configuration */
  allowedCustomProcessingStepType?: string;
}

/**
 * A dependency edge between two solution artifacts.
 */
export interface DataverseDependencyEdge {
  dependentName: string;
  dependentType: string;
  requiredName: string;
  requiredType: string;
}

/** An import prerequisite declared by a ZIP manifest or solution-specific Dataverse dependency response. */
export interface MissingDependency extends DataverseDependencyEdge {
  tableLogicalNames: string[];
  requiredParent?: string;
  requiredParentDisplayName?: string;
  requiredParentId?: string;
  /** All tables linked by a required relationship (either may include it via all-subcomponents membership). */
  requiredRelatedTables?: string[];
  requiredDisplayName?: string;
  requiredSchemaName?: string;
  requiredComponentType?: number;
  dependentDisplayName?: string;
  dependentId?: string;
  requiredId?: string;
  requiredKeys?: string[];
  requiredPackages?: Array<{ appName: string; version?: string; anchor?: string }>;
  requiredSolution?: string;
  solutionUniqueName?: string;
  /** Source-environment membership only; not proof of availability in the import target. */
  environmentSolutions?: {
    status: 'complete' | 'partial' | 'unavailable' | 'unsupported';
    solutions: Array<{
      solutionId: string;
      uniqueName: string;
      displayName?: string;
      version?: string;
      isManaged?: boolean;
      tableShellOnly?: boolean;
      /** Membership inferred from a table explicitly including all its subcomponents. */
      viaTableId?: string;
      /** Logical name of the table used for an inferred membership, when resolved. */
      viaTableName?: string;
    }>;
  };
}

/** Root component identity and inclusion behaviour declared by solution.xml. */
export interface ManifestComponent {
  componentType: number;
  componentTypeName: string;
  objectId?: string;
  name: string;
  entityLogicalName?: string;
  rootComponentBehavior?: number;
}

/**
 * Policy controlling how connected Dataverse data is enumerated for a solution.
 */
export type SolutionCollectionPolicy = 'solutionOnly' | 'solutionAndDirectReferences' | 'environmentAppendix';

/** A single display-safe environment setting (name and formatted value). */
export interface EnvironmentSetting {
  name: string;
  value: string;
}

/** A titled group of related environment settings, such as Auditing or Regional Formatting. */
export interface EnvironmentSettingGroup {
  title: string;
  settings: EnvironmentSetting[];
}

/** An environment-wide count. People-related counts never include names. */
export interface EnvironmentCount {
  category: string;
  label: string;
  /** Undefined when the count could not be read; see {@link EnvironmentCount.note}. */
  value?: number;
  /** True only for an established lower bound; an aggregate-limit error does not establish one. */
  isLowerBound?: boolean;
  /** Publisher-provenance classification; absent when custom counts do not apply (for example, people). */
  custom?: {
    /** Confirmed non-Microsoft, non-default items; undefined when classification could not be read. */
    value?: number;
    /** Items whose publisher provenance could not be established; not assumed to be custom or Microsoft. */
    unclassified?: number;
    note?: string;
  };
  note?: string;
}

/** A solution installed in the environment, as listed in the Environment Appendix. */
export interface EnvironmentInstalledSolution {
  uniqueName: string;
  displayName: string;
  version: string;
  isManaged: boolean;
  publisherName?: string;
  /** Publisher identity used for custom inventory classification, not a friendly-name guess. */
  publisherUniqueName?: string;
  installedOn?: string;
}

/** A solution publisher registered in the environment. */
export interface EnvironmentPublisher {
  uniqueName: string;
  displayName: string;
  customizationPrefix?: string;
  optionValuePrefix?: number;
}

/** A provisioned (enabled) user-interface language. */
export interface EnvironmentLanguage {
  lcid: number;
  name: string;
  isBaseLanguage: boolean;
}

/** An active or inactive transaction currency. */
export interface EnvironmentCurrency {
  isoCode: string;
  name: string;
  symbol?: string;
  precision?: number;
  exchangeRate?: number;
  isBaseCurrency: boolean;
  isActive: boolean;
}

/** A business unit; names are organizational structure, not personal data. */
export interface EnvironmentBusinessUnit {
  name: string;
  parentName?: string;
  isDisabled: boolean;
}

/** A Microsoft or ISV application package installed through Power Platform App Management. */
export interface EnvironmentApplicationPackage {
  name: string;
  uniqueName?: string;
  version?: string;
  state?: string;
  publisherName?: string;
}

/**
 * Environment-wide information collected once per Dataverse documentation run when the
 * Environment Appendix collection policy is selected. Rendered only in the consolidated
 * "All Selected Solutions" document, never in individual solution documents.
 *
 * Privacy: contains no environment-variable values, secrets, record payloads, or named users.
 */
export interface EnvironmentAppendix {
  /** ISO timestamp when collection completed. */
  collectedAt: string;
  /** Identity, version, and hosting details (connection, organization, tenant, geo). */
  identity: EnvironmentSetting[];
  /** Organization-table settings grouped by administrative area. */
  settingGroups: EnvironmentSettingGroup[];
  /** Power Platform API environment-management settings, when the connection allows the API. */
  powerPlatformSettings: EnvironmentSetting[];
  /** Explains why Power Platform API data is absent or partial. */
  powerPlatformStatus?: string;
  languages: EnvironmentLanguage[];
  currencies: EnvironmentCurrency[];
  counts: EnvironmentCount[];
  solutions: EnvironmentInstalledSolution[];
  publishers: EnvironmentPublisher[];
  businessUnits: EnvironmentBusinessUnit[];
  applicationPackages: EnvironmentApplicationPackage[];
  /** Per-section collection failures; other sections remain usable. */
  warnings: string[];
}

/**
 * Dataverse-only insight payload for advanced documentation sections.
 */
export interface DataverseInsights {
  customApis: DataverseCustomApiDefinition[];
  dependencies: DataverseDependencyEdge[];
}

// ---------------------------------------------------------------------------
// Top-level parsed solution
// ---------------------------------------------------------------------------

/**
 * Metadata parsed from solution.xml at the root of the solution ZIP.
 */
export interface SolutionMetadata {
  /** Unique name of the solution */
  uniqueName: string;
  /** Friendly display name */
  displayName: string;
  /** Solution version string */
  version: string;
  /** Publisher display name */
  publisherName: string;
  /** Publisher unique name */
  publisherUniqueName?: string;
  publisherPrefix?: string;
  solutionPrefix?: string;
  /** Description */
  description?: string;
  /** Managed/Unmanaged flag */
  isManaged: boolean;
  /** Explicit solution-level import prerequisites declared in solution.xml. */
  dependencies?: SolutionDependency[];
}

export interface SolutionDependency {
  solutionName: string;
  displayName?: string;
  version?: string;
  versionSource?: 'minimum' | 'exported';
  isInternal?: boolean;
  dependentComponentInfo?: string;
}

/** A solution-scoped configuration or column component with collected, display-safe metadata. */
export interface DocumentedSolutionComponent {
  componentType: number;
  componentTypeName: string;
  objectId: string;
  name: string;
  /** Metadata-backed record table, or the parent table for a column. */
  entityLogicalName?: string;
  /** Selected configuration metadata; never arbitrary record payloads or credentials. */
  properties: Array<{ name: string; value: string }>;
}

/** Inventory retained with an explicit reason when a component cannot be documented. */
export interface UnresolvedSolutionComponent {
  componentType: number;
  objectId: string;
  componentTypeName?: string;
  error?: string;
}

/** Normalized ZIP or Dataverse solution model shared by documentation and export generators. */
export interface ParsedSolution {
  /** Additional solution-scoped configuration records with metadata-backed type names and properties. */
  solutionComponents?: DocumentedSolutionComponent[];
  /** Solution components that are inventoried by Dataverse but not yet fully parsed into a typed section. */
  unmappedComponents?: UnresolvedSolutionComponent[];
  /** Authoritative per-solution installation/import dependencies, never inferred from runtime metadata. */
  missingDependencies?: MissingDependency[];
  /** An explicit collection failure; do not present an empty dependency list as success. */
  missingDependenciesError?: string;
  /** Component GUIDs defined by this source ZIP or collected solution. */
  ownedComponentIds?: string[];
  /** Authoritative connected membership, kept separate from environment-expanded documentation metadata. */
  componentInventory?: Array<{ componentType: number; objectId: string; rootComponentBehavior?: number }>;
  /** Root component declarations from solution.xml, including shell-table behaviour. */
  manifestComponents?: ManifestComponent[];
  /** Source solution names represented by a consolidated report. */
  dependencySolutionUniqueNames?: string[];
  /** Collection policy used when the solution was read. */
  collectionPolicy?: SolutionCollectionPolicy;
  /** Environment-wide appendix; populated only on the consolidated "All Selected Solutions" model. */
  environmentAppendix?: EnvironmentAppendix;
  /** Metadata from solution.xml */
  metadata: SolutionMetadata;
  /** Tables / entities */
  entities: EntityDefinition[];
  /** Global option sets */
  optionSets: OptionSetDefinition[];
  /** Forms */
  forms: FormDefinition[];
  /** Views */
  views: ViewDefinition[];
  /** Processes (classic workflows, BPFs, Power Automate, Business Rules) */
  processes: ProcessDefinition[];
  /** Power Apps */
  apps: AppDefinition[];
  /** Web Resources */
  webResources: WebResourceDefinition[];
  /** Security roles */
  securityRoles: SecurityRoleDefinition[];
  /** Column-level security profiles */
  fieldSecurityProfiles: FieldSecurityProfileDefinition[];
  /** Connection references */
  connectionReferences: ConnectionReferenceDefinition[];
  /** Environment variables */
  environmentVariables: EnvironmentVariableDefinition[];
  /** Email templates */
  emailTemplates: EmailTemplateDefinition[];
  /** Reports */
  reports: ReportDefinition[];
  /** Dashboards */
  dashboards: DashboardDefinition[];
  /** Plugin assemblies (with embedded steps) */
  pluginAssemblies: PluginAssemblyDefinition[];
  /** Copilot Studio agents */
  agents: AgentDefinition[];
  /** AI model artifacts */
  aiModels: AIModelDefinition[];
  /** Desktop flow artifacts */
  desktopFlows: DesktopFlowDefinition[];
  /** Dataflow artifacts */
  dataflows: DataflowDefinition[];
  /** Custom APIs from solution archives */
  customApis: CustomAPIDefinition[];
  /** Mobile and offline profiles */
  offlineProfiles: OfflineProfileDefinition[];
  /** Dataverse-only deep insight payload */
  dataverseInsights?: DataverseInsights;
  /** Any parse warnings or non-fatal errors */
  warnings: string[];
}
