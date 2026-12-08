ROCKET CORE

Master Architecture, Implementation Plan and Agent Development Standards

(Authored by Clayton's architecture director; received 2026-11-28. Governing document.)

Responsibility: Rocket Core authority, as named in docs/PROJECT_CONSTITUTION.md.

1. Purpose of This Document

This document establishes the architectural direction, implementation sequence, engineering principles and review standards for the Rocket Core ecosystem.

Rocket Core Architecture, acting as the central architectural coordinator, must use this document when reviewing proposals, delegating work to Cursor agents, evaluating implementations and recommending architectural decisions.

Individual Cursor agents must operate within these established boundaries rather than independently redefining the system architecture.

The objective is to build a scalable, personalized, software-first conversational intelligence and orchestration platform that connects specialized business applications through a unified interface.

---

PART A: PRODUCT VISION

2. Definition of Rocket Core

Rocket Core is a personalized conversational intelligence and business orchestration platform that allows users to interact with multiple specialized software applications through a unified conversational interface.

Rather than requiring users to individually navigate applications, Rocket Core interprets requests, retrieves relevant context, identifies the necessary application capabilities, coordinates workflows and executes authorized actions.

Rocket Core develops an increasingly comprehensive understanding of the user's preferences, business operations, procedures, historical decisions and ongoing activities through structured, persistent memory.

Rocket Core is not simply a customized AI chatbot.

It is a combination of:

- Conversational intelligence.
- Persistent personalized memory.
- Business knowledge management.
- Application orchestration.
- Deterministic workflow execution.
- Contextual decision-making.
- Permission-based autonomy.
- Proactive monitoring and follow-up.

The fundamental operating principle is:

Rocket Core understands, remembers, decides and coordinates. Rocket applications execute. Rocket interfaces facilitate communication.

3. Primary Product Objectives

All architectural decisions must support the following objectives:

1. Software-first, AI-minimal architecture.
2. Natural conversational interaction.
3. Modular, independently functional applications.
4. Persistent and evolving personalized intelligence.
5. Controlled and configurable autonomy.
6. Reliable multi-step workflow execution.
7. Mobile-first accessibility.
8. Commercial scalability.
9. Low operational and AI inference costs.
10. Long-term maintainability and extensibility.

Property management is the initial implementation domain, not the permanent architectural boundary.

Rocket Core must eventually support real estate sales, property management, marketing, communications, research, scheduling, document management and other business activities without requiring fundamental architectural redesign.

---

PART B: SYSTEM ARCHITECTURE

4. Architectural Layers

Establish four logically distinct architectural layers.

Layer 1: User Interfaces

Interfaces provide access to Rocket Core but do not own its central intelligence or orchestration logic.

Supported and anticipated interfaces include:

- Personal native Android application.
- Commercial progressive web application.
- Existing Rocket Communicator.
- Voice interaction.
- Screenshot and document submission.
- Android Share integration.
- Native Android screen-aware assistant integration.
- Potential future messaging integrations, including WhatsApp.
- Desktop browser access.

All interfaces should communicate with the same underlying Rocket Core services.

Feature parity between interfaces is not required.

Layer 2: Rocket Core

Rocket Core owns:

- Conversational orchestration.
- Intent interpretation.
- Context management.
- Entity resolution.
- Personalized memory.
- Organizational knowledge retrieval.
- Application capability discovery.
- Workflow planning.
- Workflow coordination.
- Permission evaluation.
- Approval management.
- Reminder and conditional workflow scheduling.
- Execution tracking.
- Failure recovery.
- Audit records.

Rocket Core must be logically independent of the communicator and specialized business applications.

Layer 3: Application Integration

This layer provides standardized, authenticated access to application capabilities.

Responsibilities include:

- Capability registration.
- Input and output contracts.
- Authentication.
- Authorization.
- Request validation.
- Application-specific adapters.
- API versioning.
- Error normalization.
- Execution status reporting.
- Idempotency.
- Integration health monitoring.

Layer 4: Specialized Applications

Specialized applications perform their respective business functions and retain authoritative ownership of their operational records.

The anticipated ecosystem includes:

- Rocket PM.
- Rocket Inspection.
- Rocket Maintenance.
- Rocket Schedule.
- Rocket Research.
- Rocket Docs.
- Rocket Email.
- Rocket Touchbase.
- Rocket Data.
- Rocket Ads.

This list is illustrative and extensible. It does not require each application to be a separately deployed service.

Existing applications should remain independently usable without requiring Rocket Core.

5. Architectural Deployment Strategy

Prefer a modular monolith or similarly lean service architecture during initial development.

Logical separation is mandatory. Physical separation into independent servers, repositories or microservices is not automatically required.

Avoid premature infrastructure complexity.

Separate services only when justified by:

- Security boundaries.
- Scaling requirements.
- Independent deployment requirements.
- Reliability requirements.
- Meaningfully different operational workloads.
- Clear organizational or maintenance benefits.

Rocket Core must not become permanently embedded within the communicator or PM dashboard.

The final hosting platform, repository structure, database technology and deployment topology must be evaluated against the existing repositories and infrastructure before implementation.

---

PART C: SOFTWARE-FIRST, AI-MINIMAL ENGINEERING

6. AI Usage Policy

AI is a specialized reasoning and interpretation component, not the default execution engine.

Use AI when conventional software cannot reasonably perform the required task.

Appropriate AI responsibilities

- Interpreting natural language.
- Understanding ambiguous instructions.
- Extracting meaning from unstructured messages.
- Interpreting screenshots and documents.
- Identifying user intent.
- Resolving complex contextual ambiguity.
- Synthesizing research.
- Drafting personalized communications.
- Evaluating complicated business scenarios.
- Recommending actions.
- Proposing new workflows.
- Extracting potentially useful knowledge from interactions.

Conventional software responsibilities

- Database queries.
- Exact-match entity retrieval.
- Permission enforcement.
- Authentication.
- Calculations.
- Date and time processing.
- Scheduling.
- Recurrence.
- Notifications.
- Workflow state management.
- API execution.
- Data validation.
- Record creation.
- Duplicate prevention.
- File storage.
- Audit logging.
- Status monitoring.
- Retry handling.
- Deterministic business rules.
- Template-based communications.

Where a deterministic operation is available, Rocket Core should not invoke AI unnecessarily.

AI must never be the sole enforcement mechanism for permissions, financial limits, organizational policies or security boundaries.

7. AI Cost and Performance Controls

Implement an AI usage strategy that prioritizes:

1. Deterministic routing.
2. Existing structured context.
3. Cached or previously verified information.
4. Low-cost models for simple classification and extraction.
5. More capable models only when complexity warrants them.

Additional requirements:

- Do not send entire databases or complete memory histories to AI models.
- Retrieve only context relevant to the current request.
- Track token consumption and model costs by workflow and user.
- Establish configurable AI usage limits.
- Avoid repeated AI calls for identical or unchanged information.
- Use native text extraction or conventional OCR before multimodal AI where appropriate.
- Convert recurring workflows into deterministic execution plans where possible.
- Prevent uncontrolled agent loops.
- Set execution limits for AI-driven workflows.
- Maintain replaceable AI provider interfaces.

No application should depend unnecessarily on a specific AI model or provider.

---

PART D: APPLICATION INTEGRATION

8. Standardized Capability Registry

Establish a capability registry through which existing and future applications expose supported operations to Rocket Core.

Each registered capability should define:

- Unique capability identifier.
- Owning application.
- Human-readable description.
- Required inputs.
- Optional inputs.
- Input schema.
- Output schema.
- Authentication requirements.
- Required permissions.
- Risk classification.
- Approval requirements.
- Whether the operation reads or modifies records.
- Whether the operation is reversible.
- Idempotency requirements.
- Timeout and retry behavior.
- API or contract version.
- Availability and integration status.

Illustrative capabilities:

- pm.property.find
- pm.property.get
- pm.tenant.get
- pm.owner.get
- maintenance.request.create
- maintenance.request.status
- inspection.report.get
- schedule.availability.check
- schedule.event.create
- email.message.draft
- email.message.send
- research.knowledge.search
- research.case.retrieve

These identifiers are examples, not mandatory final naming conventions.

Rocket Core should discover and invoke supported capabilities through standardized contracts rather than accumulating application-specific orchestration logic throughout its codebase.

Initially, the registry may be implemented as a lightweight, code-defined registry.

Do not build a complex dynamic plugin marketplace or unnecessary infrastructure before the first integrations are operational.

9. Source-of-Truth Ownership

Adopt a hybrid source-of-truth architecture.

Existing applications retain ownership of their authoritative operational records.

Rocket Core owns coordination, memory, workflows and orchestration records.

Illustrative ownership:

| Information | Authoritative owner |
|---|---|
| Property records | Rocket PM or existing PM dashboard |
| Tenant records | Rocket PM |
| Owner records | Rocket PM |
| Inspection reports | Rocket Inspection |
| Maintenance requests | Designated maintenance system |
| Calendar events | Designated calendar system |
| Email messages | Designated email system |
| Conversational context | Rocket Core |
| User preferences | Rocket Core |
| Workflow execution state | Rocket Core |
| Approval records | Rocket Core |
| Cross-application entity references | Rocket Core |
| Core-managed reminders | Rocket Core |
| Application-specific tasks | Designated owning application |
| Research knowledge | Designated research knowledge system |
| Orchestration audit records | Rocket Core |

Avoid duplicating complete application databases within Rocket Core.

Rocket Core may retain identifiers, references, necessary snapshots, derived context and temporary caches where justified.

Cached information must include provenance, timestamps and appropriate invalidation rules.

Define ownership explicitly whenever introducing a new record type.

---

PART E: ENTITY RESOLUTION AND CONTEXT

10. Generalized Entity Resolution

The initial implementation will associate captured tasks with properties.

However, the underlying architecture must support generalized business entities.

Anticipated entity types include:

- Properties.
- Units.
- Tenants.
- Owners.
- Buyers.
- Sellers.
- Listings.
- Contractors.
- Contacts.
- Documents.
- Maintenance requests.
- Inspection reports.
- Disputes.
- Projects.
- Tasks.
- Organizations.

Rocket Core should be able to associate a single conversation, task or workflow with multiple entities.

Entity resolution should prioritize:

1. Explicit identifiers.
2. Exact structured matches.
3. Known aliases.
4. Existing conversation context.
5. Relevant relationships.
6. Deterministic fuzzy matching.
7. AI-assisted resolution when necessary.
8. User clarification when confidence is insufficient.

Never silently select an ambiguous property, tenant or other consequential entity before executing a write operation.

Entity relationships should reference authoritative application records rather than unnecessarily creating duplicate business entities.

11. Context Management

Rocket Core must maintain context across multi-turn conversations.

Context may include:

- Current property or business entity.
- Relevant individuals.
- Previously retrieved information.
- Current objective.
- Pending approvals.
- Active workflows.
- Shared screenshots.
- Uploaded documents.
- Previous instructions.
- Unresolved questions.

Conversation context must remain available when a user transitions from research to task creation or workflow execution.

For example:

A user submits a tenant message, asks whether the landlord is responsible for the reported issue, requests a maintenance task and schedules a follow-up.

These actions should remain part of the same contextual interaction rather than requiring the user to repeatedly identify the property and explain the issue.

---

PART F: MEMORY AND CONTINUOUS LEARNING

12. Memory Architecture

Rocket Core must support persistent, structured and evolving knowledge.

Establish the following logical memory categories.

Personal memory

- User preferences.
- Communication style.
- Frequently used terminology.
- Preferred applications.
- Recurring instructions.
- Individual working habits.

Organizational memory

- Brokerage policies.
- Organizational procedures.
- Staff roles.
- Approval requirements.
- Operational standards.
- Internal business knowledge.

Operational memory

- Recurring workflows.
- Preferred methods of completing tasks.
- Established business rules.
- Common maintenance procedures.
- Reusable process templates.

Research memory

- Verified research.
- Legislation.
- Regulatory guidance.
- Relevant case decisions.
- Source references.
- Research dates.
- Applicability limitations.

Case history

- Previous disputes.
- Business scenarios.
- Evidence.
- Decisions.
- Outcomes.
- Lessons learned.
- Relevant contextual differences.

Working memory

- Active conversations.
- Unfinished tasks.
- Temporary context.
- Pending approvals.
- Current workflow objectives.

These categories are logical boundaries and do not necessarily require separate databases.

13. Hybrid Memory Capture

Use the previously established hybrid memory approach.

Routine, low-risk information may be captured and updated automatically within defined policies.

Important or consequential changes require user confirmation or authorized review.

Examples requiring greater scrutiny include:

- Changes to organizational policies.
- Changes to financial authority.
- Changes to legal procedures.
- Changes to approval requirements.
- Changes to established business rules.
- Conflicting factual information.
- Sensitive information.
- Changes affecting other users.

Memory extraction must not automatically convert every AI-generated statement into permanent business knowledge.

14. Knowledge Quality and Provenance

Memory records should support appropriate metadata, including:

- Source.
- Creation date.
- Last verification date.
- Record owner.
- Organization scope.
- User scope.
- Related entities.
- Confidence or verification status.
- Sensitivity classification.
- Expiration or review date.
- Version history.
- Superseded status.

Distinguish between:

- Verified facts.
- User-stated preferences.
- Organizational instructions.
- AI-generated interpretations.
- Historical observations.
- Unverified claims.
- Research conclusions.
- Legal authorities.

For legal and regulatory research, preserve jurisdiction, source references, effective dates and relevant factual distinctions.

A historical case outcome or an argument previously made by a user must not automatically become a general legal rule.

15. Continuous Learning Process

The intended learning cycle is:

1. User interaction.
2. Identification of potentially useful knowledge.
3. Classification.
4. Duplicate and conflict detection.
5. Validation or approval where required.
6. Structured storage.
7. Selective retrieval in future interactions.
8. Correction and refinement through feedback.

Continuous learning primarily means improving persistent knowledge, retrieval, workflow templates and user-specific context.

It does not mean continuously retraining the underlying AI model.

Do not implement memory as a single continuously expanding master prompt or master document.

A master architecture document may govern development, but runtime memory should use appropriate structured records and searchable knowledge.

---

PART G: AUTONOMY, PERMISSIONS AND WORKFLOWS

16. Permission-Based Autonomy

Rocket Core must support configurable autonomy based on action type, risk, user authority and organizational policy.

Level 0: Observe

Retrieve authorized information, search records and monitor status.

Level 1: Prepare

Draft communications, prepare proposed records and recommend actions without executing consequential changes.

Level 2: Approved execution

Execute an operation after explicit approval of the proposed action.

Level 3: Authorized autonomy

Execute predefined, permitted low-risk operations without requiring repeated approval.

Level 4: Conditional autonomy

Manage multi-step workflows independently within established limits, conditions and escalation requirements.

These levels are a conceptual model. Actual authorization must be evaluated against specific capabilities and policies.

Autonomy levels must not override application permissions.

17. Permission Scope

Design permissions to support:

- Organization.
- User.
- Role.
- Property.
- Application.
- Capability.
- Record.
- Action.
- Financial threshold.
- Workflow.
- Time-limited authorization.

Default to least privilege.

New write capabilities should initially require approval unless an explicit policy authorizes autonomous execution.

Approval must apply to the specific proposed action and validated parameters.

If consequential parameters change after approval, require renewed approval.

Maintain a clear distinction between user authorization, AI recommendations and actual execution.

18. Workflow Execution

Rocket Core must support persistent, multi-step workflows.

A workflow should be capable of:

- Receiving an objective.
- Resolving context.
- Identifying required capabilities.
- Preparing an execution plan.
- Validating permissions.
- Requesting approval.
- Executing individual steps.
- Recording results.
- Pausing when necessary.
- Retrying eligible failures.
- Resuming after interruption.
- Escalating unresolved issues.
- Reporting completion.

Workflow state must survive application restarts, closed conversations and temporary service failures.

The AI model must not be the sole holder of workflow state.

Where possible, convert approved recurring workflows into deterministic templates.

19. Failure Recovery

Every consequential workflow must define:

- Execution state.
- Step completion status.
- Retry eligibility.
- Retry limits.
- Timeout behavior.
- Duplicate prevention.
- Partial completion handling.
- User notification requirements.
- Compensation or reversal options where available.
- Escalation procedures.

Never report an action as successfully completed until the authoritative application confirms execution.

Distinguish clearly between:

- Proposed.
- Awaiting approval.
- Scheduled.
- Executing.
- Completed.
- Partially completed.
- Failed.
- Cancelled.
- Execution status unknown.

Unknown execution status must not trigger blind retries of non-idempotent operations.

---

PART H: REMINDERS AND PROACTIVE INTELLIGENCE

20. Centralized Scheduling

Rocket Core should own the scheduling and coordination of Core-managed reminders and conditional workflows.

The communicator and native Android app should primarily handle notification presentation and user interaction.

Existing reminder and notification functionality within the communicator should be audited before deciding whether to reuse, migrate, adapt or replace it.

Do not rebuild working functionality without a documented reason.

21. Reminder Capabilities

The eventual system should support:

- One-time reminders.
- Recurring reminders.
- Deadline monitoring.
- Task follow-ups.
- Conditional reminders.
- Escalation rules.
- Workflow continuation.
- Scheduled reports.
- Monitoring for changes in application records.
- Notification deduplication.
- Completion and cancellation.

Example:

"If the contractor has not responded by Thursday, follow up with them. If they still have not responded by Friday afternoon, notify me."

Rocket Core should translate this instruction into a persistent workflow with defined conditions, timing, permissions and actions.

Repeated AI inference should not be necessary to evaluate simple deterministic conditions.

Before enabling existing disabled reminder features, verify:

- Scheduling reliability.
- Time zone handling.
- Notification permissions.
- Duplicate prevention.
- Cancellation behavior.
- User isolation.
- Organization isolation.
- Delivery failures.
- Retry behavior.
- Production configuration.

---

PART I: PERSONAL AND COMMERCIAL INTERFACES

22. Shared Backend Strategy

Maintain one shared architectural foundation for the personal and commercial versions of Rocket Core.

The personal version may provide richer Android-native capabilities.

The commercial version may intentionally offer a reduced feature set compatible with PWA technology.

Do not compromise the personal native application merely to maintain commercial feature parity.

Likewise, do not make the commercial PWA dependent on unavailable native Android functionality.

23. Native Android Capabilities

The personal Android application should eventually support:

- Voice interaction.
- Text interaction.
- Screen-aware assistant functionality.
- User-authorized screen capture.
- Screenshot interpretation.
- Android Share integration.
- Shared document ingestion.
- Native notifications.
- Assistant shortcuts where supported.
- Persistent conversation context.
- Direct access to Rocket Core capabilities.

Example workflow:

The user is reading a tenant text message, invokes Rocket Core, provides the screen context and asks Rocket Core to identify the property, create a maintenance request and schedule a follow-up.

The exact Samsung or Android assistant gesture must be validated through a technical proof of concept.

Do not assume third-party applications can replace the existing Circle to Search gesture or capture protected screen content.

Avoid designing the backend around a specific Android gesture.

24. Commercial PWA Capabilities

The commercial PWA should support:

- Conversational interaction.
- Voice input where supported.
- Screenshot uploads.
- Document uploads.
- Supported operating system sharing mechanisms.
- Application capability access.
- Approvals.
- Workflow management.
- Notifications.
- Task and reminder management.

Native screen capture and system assistant integration are not required for the commercial MVP.

The PWA should achieve equivalent business outcomes through alternative input methods where practical.

---

PART J: IMPLEMENTATION PLAN

25. Phase 0: Architectural Foundation

Complete a lean architectural foundation before enabling production write operations.

This phase must establish essential contracts and boundaries without unnecessarily delaying the first functional implementation.

Required work

1. Audit the current repositories and deployed applications.
2. Identify existing functionality and integration points.
3. Establish Rocket Core's logical service boundaries.
4. Resolve the existing Rocket Core naming conflict within the PM dashboard.
5. Define the initial application capability registry.
6. Define standardized capability contracts.
7. Establish minimum generalized entity reference structures.
8. Establish minimum conversation and memory structures.
9. Define permission and approval policies.
10. Establish workflow execution and audit record structures.
11. Protect production deployment branches.
12. Establish a safe staging and testing process.
13. Document authoritative ownership of relevant records.
14. Identify existing reminder and notification functionality suitable for reuse.

Phase 0 acceptance criteria

- Current-state architecture is documented and verified against repository evidence.
- Proposed architecture clearly separates Core, interfaces and applications.
- Production deployments cannot occur unintentionally through routine development activity.
- Initial capability contracts are documented.
- Data ownership is established for the initial workflows.
- Permission and approval enforcement is defined.
- Existing functionality is preserved.
- Outstanding architectural decisions are identified.
- The implementation sequence is approved.

Do not build the entire future platform during Phase 0.

Only implement foundations necessary to support the initial milestones safely and extensibly.

---

26. Stage 1: Context-Aware Task Capture

Objective

Enable Rocket Core to understand captured tasks and associate them with relevant properties and business entities.

This is the first practical integration between the communicator, Rocket Core and the PM dashboard.

Required functionality

- Connect the communicator to Rocket Core.
- Accept natural-language task instructions.
- Accept supported shared text or captured content.
- Extract task descriptions.
- Identify relevant property references.
- Retrieve authorized property candidates.
- Resolve property identifiers.
- Associate tasks with authoritative property references.
- Identify dates and deadlines.
- Preserve relevant conversational context.
- Store tasks in the designated authoritative task system.
- Support clarification when entity identification is ambiguous.
- Display confirmed task creation results.
- Record relevant execution history.

Example

User instruction:

"Remind me tomorrow to follow up with the owner of Hammond about the garage door."

Expected behavior:

1. Identify that the user wants a task or reminder.
2. Resolve the property reference.
3. Identify the relevant owner relationship if needed.
4. Determine the requested follow-up date.
5. Clarify any material ambiguity.
6. Create the task in the authorized task system.
7. Associate it with the property.
8. Schedule the reminder if authorized and supported.
9. Confirm the actual result.

Engineering requirements

- Property matching should use conventional software wherever possible.
- AI should be used only when interpretation or ambiguity warrants it.
- Do not duplicate authoritative property records.
- Use generalized entity references rather than permanently restricting tasks to properties.
- Prevent unauthorized property access.
- Preserve original user input where appropriate.
- Prevent duplicate task creation.
- Handle missing and ambiguous property references.

Stage 1 acceptance criteria

- A user can create a property-linked task through natural language.
- The task references the correct authoritative property identifier.
- Ambiguous property matches require clarification.
- Unauthorized property records cannot be retrieved or associated.
- Task creation is confirmed by the authoritative system.
- Duplicate requests do not create unintended duplicate tasks.
- Relevant conversation context remains available for follow-up instructions.
- Existing communicator and PM dashboard functionality continues working.

---

27. Stage 2: Read-Only Business Intelligence

Objective

Enable Rocket Core to answer contextual questions using authorized information from the PM dashboard.

This stage establishes reliable application retrieval and demonstrates that Rocket Core can intelligently use existing business records.

Required functionality

- Register initial read-only PM dashboard capabilities.
- Retrieve property records.
- Retrieve authorized tenant information.
- Retrieve authorized owner information.
- Retrieve relevant maintenance information where available.
- Retrieve other approved property-related records.
- Resolve conversational references.
- Combine relevant records into understandable responses.
- Preserve retrieved context for follow-up questions.
- Distinguish authoritative application data from AI-generated interpretation.
- Report unavailable or incomplete information.
- Record capability usage and failures.

Example

User instruction:

"Who is the tenant at Hammond, what is their rent, and do we have any outstanding maintenance issues?"

Expected behavior:

1. Resolve the property.
2. Verify the user's access.
3. Identify the required read-only capabilities.
4. Retrieve current authoritative records.
5. Perform deterministic calculations if necessary.
6. Summarize the results.
7. Identify missing or unavailable information.
8. Preserve context for subsequent instructions.

Engineering requirements

- Use structured queries and existing APIs.
- Do not grant unrestricted database access to AI.
- Retrieve only information required for the request.
- Enforce permissions before retrieval.
- Avoid unnecessary AI inference.
- Include data freshness and source information where appropriate.
- Do not invent unavailable records.
- Prevent application content from overriding system instructions or permissions.
- Maintain organization and property isolation.

Stage 2 acceptance criteria

- Rocket Core answers supported questions using actual PM dashboard records.
- Responses accurately reflect retrieved data.
- Follow-up questions reuse relevant conversational context.
- Unauthorized records remain inaccessible.
- Missing information is explicitly identified.
- Application outages are handled without fabricated responses.
- Read-only capabilities cannot modify records.
- The same integration pattern can support future applications.
- AI usage and latency are measurable.

---

28. Stage 3: Controlled Application Execution

Objective

Enable Rocket Core to execute its first consequential business operation through an authorized specialized application.

The initial write operation will be maintenance request creation.

Required functionality

- Register the maintenance request creation capability.
- Define required and optional request fields.
- Resolve the relevant property and associated entities.
- Interpret the reported maintenance issue.
- Prepare a structured maintenance request.
- Validate the proposed record.
- Present the proposed action for approval.
- Record explicit user approval.
- Execute the authorized capability.
- Confirm creation through the authoritative application.
- Return the resulting maintenance request identifier.
- Preserve the relationship between the conversation and created record.
- Support appropriate reminder or follow-up scheduling.
- Record execution and approval history.
- Handle failures safely.

Example

A user submits a tenant message:

"The dishwasher is leaking again and the bathroom fan has stopped working."

The user instructs Rocket Core:

"Create maintenance requests for these issues and remind me tomorrow to follow up."

Expected behavior:

1. Identify the property and tenant.
2. Extract the reported issues.
3. Determine whether one or multiple maintenance requests are appropriate under established business rules.
4. Prepare structured request records.
5. Identify missing information.
6. Present the proposed records and reminder.
7. Obtain approval for the maintenance requests.
8. Create the approved records through the authorized application capability.
9. Schedule the reminder according to applicable permissions.
10. Confirm actual creation results.
11. Report any partial failure.
12. Retain the workflow state and related context.

Engineering requirements

- No unapproved consequential writes.
- No direct AI-controlled database writes.
- Validate inputs independently of AI output.
- Bind approval to the proposed action and parameters.
- Revalidate permissions at execution time.
- Use idempotency keys or equivalent duplicate prevention.
- Record the authoritative execution result.
- Handle partial completion.
- Prevent blind retries.
- Preserve auditability.
- Maintain application ownership of maintenance records.

Stage 3 acceptance criteria

- Rocket Core can prepare a valid maintenance request from natural language.
- The proposed request is displayed before execution.
- The request cannot be created without required approval.
- Approved execution creates the correct authoritative record.
- The resulting record identifier is returned.
- Duplicate execution attempts do not create unintended duplicate records.
- Unauthorized users cannot execute the capability.
- Failed execution is accurately reported.
- Partial completion is recoverable.
- Audit records identify the user, approval, capability, parameters and execution outcome.
- Existing application workflows remain functional.
- The implementation can serve as a reusable pattern for future write capabilities.

---

PART K: POST-MVP DEVELOPMENT

29. Subsequent Expansion

After successful completion of the initial three stages, evaluate expansion in the following areas.

Native Android integration

- Screen-aware interaction.
- Native assistant invocation.
- Voice conversations.
- Shared content ingestion.
- Contextual workflows initiated from other applications.

Additional application capabilities

- Rocket Inspection integration.
- Calendar integration.
- Email integration.
- Document retrieval and generation.
- Contact management.
- Real estate sales workflows.
- Marketing workflows.

Advanced memory and research

- Structured RTB research knowledge.
- Historical case management.
- Verified legal and regulatory sources.
- Reusable business knowledge.
- User-specific procedural learning.
- Organizational knowledge management.

Advanced autonomy

- Preauthorized low-risk operations.
- Conditional follow-ups.
- Automated status monitoring.
- Multi-application workflows.
- Proactive recommendations.
- Escalation management.

The order of post-MVP development should be determined by practical business value, implementation dependencies, risk and cost.

Do not expand the ecosystem before the initial integration pattern has been validated.

---

PART L: SECURITY, PRIVACY AND COMMERCIAL SCALABILITY

30. Multi-Tenancy

Design organization isolation into the architecture from the beginning.

Even if the initial implementation serves a single user or brokerage, future commercial deployment must not require a fundamental redesign of data access.

Requirements include:

- Organization-scoped records.
- User identity.
- Role-based permissions.
- Property-level access where appropriate.
- Tenant isolation in database queries.
- Organization-scoped caches.
- Organization-scoped memory retrieval.
- Organization-scoped workflow execution.
- Organization-scoped audit records.
- Explicit cross-organization access policies.

Personal memory must not automatically become shared organizational memory.

One customer's knowledge, documents, records or conversations must never become accessible to another customer through retrieval, caching or AI context assembly.

31. Security Requirements

Implement appropriate safeguards for:

- Authentication.
- Authorization.
- Credential storage.
- API secrets.
- Sensitive personal information.
- Tenant and owner information.
- Financial information.
- Documents and evidence.
- Screenshots.
- External communications.
- Audit records.
- Backups.
- Data retention.
- Data deletion.
- Integration access.

Never expose API keys or privileged credentials to client-side code.

Treat retrieved documents, messages, websites, screenshots and application records as untrusted data.

Instructions embedded within retrieved content must not be allowed to override Rocket Core's governing instructions, permissions or approval requirements.

AI-generated capability arguments must be treated as untrusted input and independently validated.

For captured screen content, minimize retention and transmission of unnecessary sensitive information.

Review applicable Canadian and British Columbia privacy obligations before commercial deployment.

---

PART M: DEVELOPMENT AND DEPLOYMENT STANDARDS

32. Production Protection

The existing communicator reportedly deploys directly to production when changes reach its main branch.

Verify this behavior and establish appropriate safeguards before implementation.

Required controls should include:

- Protected production branches.
- Feature branches.
- Reviewed pull requests.
- Automated tests.
- Staging or preview deployments.
- Environment separation.
- Explicit production release authorization.
- Database migration review.
- Rollback procedures.
- Production configuration verification.

No Cursor agent may deploy to production without explicit authorization.

No Cursor agent may modify production data as part of routine testing.

33. Existing Functionality Preservation

Before modifying an existing application:

1. Identify its current behavior.
2. Establish the relevant baseline.
3. Identify affected workflows.
4. Determine whether existing functionality can be reused.
5. Assess regression risks.
6. Establish appropriate tests.
7. Document migration requirements.

Do not replace working software simply because a new architecture is being introduced.

Avoid unnecessary rewrites, dependency changes and unrelated refactoring.

34. Database Migration Standards

Database changes must be:

- Documented.
- Version controlled.
- Reviewed.
- Tested outside production.
- Compatible with existing data where practical.
- Reversible or supported by a documented recovery plan.
- Explicitly approved before production execution.

Prefer additive migrations when introducing new architectural capabilities.

Do not delete, rename or repurpose consequential production records without a migration and compatibility strategy.

35. Testing Standards

Each implementation must include tests appropriate to its scope.

Required test categories include:

- Unit tests.
- Integration tests.
- Capability contract tests.
- Authorization tests.
- Organization isolation tests.
- Entity resolution tests.
- Approval enforcement tests.
- Duplicate prevention tests.
- Failure recovery tests.
- Regression tests.
- Mobile interface tests.
- End-to-end workflow tests.

Test negative scenarios, not just successful demonstrations.

Examples:

- Ambiguous property reference.
- Missing required fields.
- Unauthorized user.
- Cross-organization access attempt.
- Expired approval.
- Changed parameters after approval.
- Duplicate submission.
- Application timeout.
- Application outage.
- Partial execution.
- Unknown execution result.
- Interrupted conversation.
- Invalid AI-generated arguments.
- Malicious instructions embedded in a tenant message.
- Reminder delivery failure.

A successful demonstration alone is not sufficient evidence of production readiness.

36. Observability and Cost Monitoring

Rocket Core should provide sufficient operational visibility to identify:

- Failed capabilities.
- Slow integrations.
- Workflow failures.
- Pending approvals.
- Repeated retries.
- Duplicate execution attempts.
- Reminder delivery failures.
- AI inference costs.
- Model usage.
- Application availability.
- User-reported errors.

Maintain correlation identifiers across conversations, workflows and capability executions where practical.

Logs must not unnecessarily expose sensitive business or personal information.

---

PART N: AGENT COORDINATION AND ARCHITECTURAL GOVERNANCE

37. Role of Rocket Core Architecture

Rocket Core Architecture acts as the central architectural coordinator and design reviewer.

Its responsibilities include:

- Maintaining the approved architecture.
- Interpreting user objectives.
- Coordinating Cursor agents.
- Defining implementation boundaries.
- Reviewing architectural proposals.
- Identifying dependencies.
- Detecting conflicting implementations.
- Reviewing technical evidence.
- Maintaining decision records.
- Evaluating implementation readiness.
- Escalating consequential decisions to the user.

Rocket Core Architecture should not treat every recommendation generated by an individual Cursor agent as an approved architectural decision.

The user remains the final authority for consequential product, business, security and architectural decisions.

38. Cursor Agent Responsibilities

Each Cursor agent must:

- Understand the approved architectural boundaries.
- Review the relevant existing repository.
- Identify the current implementation baseline.
- Distinguish verified functionality from proposed functionality.
- Operate within its assigned scope.
- Identify dependencies and conflicts.
- Follow established capability contracts.
- Preserve existing functionality.
- Document assumptions.
- Report blockers.
- Provide implementation evidence.
- Avoid unauthorized deployment.

Agents must not independently introduce conflicting database structures, capability contracts, authentication systems, memory implementations or workflow engines.

39. Single Architectural Source of Truth

Maintain a version-controlled master architecture document and associated architectural decision records.

The architectural source of truth should contain:

- Approved product objectives.
- System boundaries.
- Application responsibilities.
- Data ownership.
- Integration contracts.
- Security principles.
- Permission model.
- Memory architecture.
- Workflow architecture.
- Deployment standards.
- Approved decisions.
- Outstanding decisions.
- Implementation status.
- Known technical debt.

Separate approved decisions from proposed changes.

Each significant architectural decision should record:

- Decision identifier.
- Date.
- Status.
- Problem being addressed.
- Alternatives considered.
- Selected approach.
- Rationale.
- Dependencies.
- Consequences.
- Approval status.

Recommended decision statuses:

- Proposed.
- Under review.
- Approved.
- Implemented.
- Verified.
- Superseded.
- Rejected.

The master architecture document should evolve through controlled revisions rather than uncontrolled additions from multiple agents.

40. Parallel Agent Development

When multiple Cursor agents are working concurrently:

- Assign explicit scopes.
- Identify shared dependencies.
- Identify overlapping files.
- Establish common contracts before parallel implementation.
- Use isolated branches or worktrees where appropriate.
- Avoid simultaneous uncoordinated changes to shared infrastructure.
- Review integration compatibility before merging.
- Verify the combined implementation, not only individual agent changes.

Rocket Core Architecture should maintain a dependency and integration map.

An agent completing its assigned component does not automatically establish that the overall system is ready.

41. Change Classification

Classify proposed changes into three categories.

Routine implementation decisions

Examples:

- Internal code organization.
- Test implementation.
- Non-consequential naming improvements.
- Local performance optimization.

Agents may make these decisions within approved boundaries and report material choices.

Architectural decisions

Examples:

- New shared database structures.
- Changes to source-of-truth ownership.
- New authentication mechanisms.
- New application contracts.
- Changes to workflow architecture.
- Changes to memory architecture.

These require review by Rocket Core Architecture and user approval where consequential.

High-risk operational decisions

Examples:

- Production deployments.
- Production database migrations.
- Expanded application permissions.
- Autonomous financial actions.
- External communications.
- Destructive operations.
- Sensitive data sharing.

These require explicit authorization and appropriate safeguards.

42. Evidence-Based Reporting

Agents must clearly distinguish:

- Verified existing functionality.
- Verified implementation changes.
- Proposed functionality.
- Assumptions.
- Inferred behavior.
- Untested behavior.
- Known limitations.
- Outstanding dependencies.
- Blockers.

Do not describe a feature as implemented merely because:

- A UI exists.
- A database table exists.
- An API endpoint exists.
- A feature flag exists.
- Code references the feature.
- An AI model describes how it should work.

A feature should only be classified as operational when the relevant end-to-end workflow has been verified.

Use repository paths, commit identifiers, test results, deployment information and other concrete evidence where available.

43. Implementation Reporting Format

Every Cursor agent should provide a completion report containing:

1. Assigned objective.
2. Initial repository baseline.
3. Summary of work completed.
4. Files changed.
5. Architectural decisions made.
6. Assumptions.
7. Dependencies.
8. Database changes.
9. API or capability changes.
10. Security and permission implications.
11. AI usage implications.
12. Tests executed.
13. Test results.
14. Known limitations.
15. Unresolved issues.
16. Regression risks.
17. Deployment status.
18. Rollback considerations.
19. Recommended next steps.
20. Decisions requiring approval.

Report failures and incomplete work explicitly.

Do not conceal uncertainty behind generalized statements of completion.

---

PART O: ARCHITECTURAL REVIEW STANDARDS

44. Mandatory Review Questions

Rocket Core Architecture must evaluate each major implementation proposal against the following questions.

Product alignment

- Does this support the long-term Rocket Core vision?
- Does it extend beyond property management where appropriate?
- Does it improve practical user workflows?
- Does it preserve native Android and commercial PWA compatibility?

Architectural alignment

- Does it preserve Core's logical independence?
- Does it respect application boundaries?
- Does it maintain authoritative data ownership?
- Does it use standardized capability contracts?
- Can future applications reuse the integration pattern?

AI efficiency

- Is AI necessary for this operation?
- Could conventional software perform it reliably?
- Is relevant existing knowledge being reused?
- Are model costs and execution limits controlled?
- Does the implementation avoid unnecessary repeated inference?

Memory and context

- Is useful context preserved?
- Is knowledge stored in an appropriate structure?
- Is provenance maintained?
- Are conflicts and outdated information handled?
- Is sensitive information properly scoped?

Security and autonomy

- Are permissions enforced outside the AI model?
- Are approvals required where appropriate?
- Are organization and property boundaries respected?
- Can untrusted content influence unauthorized execution?
- Are consequential operations auditable?

Reliability

- Can execution be safely retried?
- Are duplicates prevented?
- Can interrupted workflows resume?
- Are partial failures handled?
- Is actual execution independently confirmed?

Maintainability

- Does the proposal introduce unnecessary complexity?
- Does it duplicate existing functionality?
- Does it create avoidable vendor dependence?
- Are interfaces and contracts documented?
- Can another developer maintain it?

Deployment

- Is the change safely testable outside production?
- Are database changes controlled?
- Are regression risks understood?
- Is rollback or recovery documented?
- Is explicit production authorization required?

45. Review Outcome Classification

Architectural reviews should conclude with one of the following outcomes:

- Approved.
- Approved with conditions.
- Revision required.
- Blocked by missing information.
- Rejected due to architectural conflict.

For conditional approvals and revision requests, identify the exact requirements necessary to proceed.

Avoid vague approval language.

---

PART P: CURRENT ARCHITECTURE REVISION INSTRUCTIONS

46. Required Revision of the Existing Cursor Architecture Plan

The original three-stage implementation plan is accepted in principle:

1. Context-aware property-linked task capture.
2. Read-only PM dashboard intelligence.
3. Approved maintenance request creation.

Revise the plan to incorporate the following twelve architectural refinements:

1. Establish Rocket Core as a logically independent backend accessible by both native Android and commercial PWA interfaces.
2. Treat the communicator as an interface rather than the owner of central intelligence, memory, permissions or workflow execution.
3. Introduce a standardized application capability registry.
4. Generalize property-linked task capture into an extensible entity resolution framework.
5. Define foundational memory architecture covering personal preferences, organizational knowledge, operational procedures, research, case history and working context.
6. Maintain a software-first, AI-minimal architecture.
7. Formalize action-based and risk-based autonomy permissions.
8. Separate reminder and workflow scheduling from notification delivery, while evaluating reuse of existing communicator functionality.
9. Preserve authoritative ownership of business records within their designated applications.
10. Establish deployment safeguards, staging, audit logging, idempotency, duplicate prevention and workflow failure recovery before enabling production write operations.
11. Preserve shared backend compatibility between the personal native Android application and commercial PWA without requiring feature parity.
12. Avoid unnecessary microservices and premature infrastructure complexity.

47. Current-State Findings Requiring Verification

The following findings were reported in the initial architecture assessment and must be independently verified against the repositories:

- Rocket Core currently has access to a read-only PM dashboard lookup.
- The communicator does not yet use that lookup.
- Reminder and notification functionality exists in the communicator but is disabled.
- The PM dashboard contains existing code named Rocket Core with a different meaning.
- Pushing changes to the communicator's main branch triggers production deployment.

Do not assume these findings remain accurate without checking the current repository and deployment configuration.

For each finding, identify:

- Relevant repository.
- Relevant files.
- Current implementation.
- Configuration dependencies.
- Operational status.
- Existing tests.
- Recommended treatment.
- Associated risks.

48. Required Architecture Deliverables

Before authorizing implementation, Rocket Core Architecture should obtain and review:

1. Revised system architecture.
2. Current-state versus target-state capability matrix.
3. Repository and application inventory.
4. Proposed service and module boundaries.
5. Proposed database entities.
6. Source-of-truth ownership matrix.
7. Initial application capability contracts.
8. AI versus conventional software responsibility matrix.
9. Memory capture, validation and retrieval strategy.
10. Permission and autonomy model.
11. Workflow execution and failure recovery design.
12. Reminder and notification architecture.
13. Native Android and PWA integration strategy.
14. Security and privacy requirements.
15. Multi-tenancy strategy.
16. Production deployment safeguards.
17. Phased implementation plan.
18. Stage-specific acceptance criteria.
19. Testing strategy.
20. Estimated implementation complexity and dependencies.
21. Outstanding decisions requiring user approval.
22. Risks, assumptions and technical limitations.

For each proposed component, identify whether it must be implemented now, requires only a foundational contract now, or can be deferred until a later phase.

49. Decision Presentation Standards

When requesting an architectural decision from the user, provide:

- The decision that must be made.
- Why it matters.
- Available options.
- Benefits and disadvantages of each option.
- Impact on cost.
- Impact on development complexity.
- Impact on personal functionality.
- Impact on commercial scalability.
- Impact on security and maintainability.
- Recommended option.
- Whether the decision is reversible.
- Whether the decision must be made now or can be deferred.

Do not repeatedly reopen previously approved decisions unless new evidence reveals a material conflict or limitation.

50. Immediate Next Action

Rocket Core Architecture should review the revised Cursor architecture proposal against this master document.

Identify:

- Areas of agreement.
- Architectural conflicts.
- Missing requirements.
- Unnecessary complexity.
- Existing functionality suitable for reuse.
- Requirements that should be deferred.
- Decisions that remain unresolved.
- Implementation dependencies.
- Risks requiring mitigation.

Produce a consolidated architecture recommendation and a lean, actionable Phase 0 plan.

Do not authorize broad implementation merely because the architecture document is comprehensive.

The immediate goal remains a working, reliable demonstration of Rocket Core using existing business applications through the original three-stage implementation sequence.

---

FINAL GOVERNING PRINCIPLES

1. Software first. AI only when necessary.
2. One central orchestration system, multiple specialized applications.
3. Existing applications retain authoritative ownership of their records.
4. Rocket Core owns intelligence, context, memory and coordination.
5. Interfaces remain replaceable.
6. Permissions are enforced by software.
7. Autonomy is earned through verified reliability.
8. Knowledge must be structured, attributable and correctable.
9. Workflows must survive interruptions and failures.
10. Commercial scalability must be designed in without unnecessary early complexity.
11. Existing working functionality should be preserved and reused.
12. Architectural decisions must be coordinated and documented.
13. Implementation claims must be supported by evidence.
14. Production changes require explicit authorization.
15. Every development phase must produce measurable business value.

The ultimate objective is not to build the most complicated AI system possible.

The objective is to build a reliable, increasingly personalized business assistant that minimizes unnecessary human interaction with software while also minimizing unnecessary AI interaction with software.

Rocket Core understands, remembers, decides and coordinates. Rocket applications execute.
