import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import {
  canonicalAgentName,
  connectNotesContextSharing,
  type ContextAgentIdentity,
  type ContextAgentBinding,
  type ContextSharingService,
} from "@howaboua/pi-agent-comms/context-sharing";
import {
  activate,
  EndpointAbsent,
  parseRouting,
  publishEndpoint,
  lookup,
  route,
  type FamilyRouting,
} from "./notes-local-endpoint.js";

import {
  ANCHOR,
  anchorFor,
  committedMember,
  commitMembership,
  createMembershipFamily,
  exactOwner,
  makeClaim,
  pendingClaim,
  parseExactOwner,
  restoreMembership,
  sameOwner,
  sessionAnchor,
  type ExactOwner,
} from "./notes-local-membership.js";
import { readSavedContext } from "./notes-saved-context.js";

const PARTICIPANT = "pi-notes/local-context-sharing";
type NotesBootstrapPayload = {
  binding: ContextAgentBinding;
  parent: ExactOwner;
};
type Preparation = { payload: string; commit(): Promise<void> };
type Bootstrap =
  | {
      protocol: 1;
      phase: "prepare";
      context: ExtensionContext;
      agent: string;
      reserveChildSessionId(): string;
      register(
        id: string,
        prepare: () => Promise<Preparation | undefined>,
      ): void;
    }
  | {
      protocol: 1;
      phase: "initialize";
      context: ExtensionContext;
      participant: { id: string; payload: string };
      accept(initialize: () => Promise<void>): void;
    };
type Owner = {
  routing: FamilyRouting;
  identity: ContextAgentIdentity;
  endpoint: Awaited<ReturnType<typeof publishEndpoint>>;
};
type State =
  | { kind: "inactive"; reason: "fresh" | "unsupported" }
  | { kind: "pending"; owner: Owner }
  | { kind: "committed"; owner: Owner };

export default function register(pi: ExtensionAPI): void {
  let state: State = { kind: "inactive", reason: "fresh" };
  let connection: ReturnType<typeof connectNotesContextSharing> | undefined;
  let registration:
    | { service: ContextSharingService; dispose(): void }
    | undefined;
  const connect = () => {
    const service = connection?.service;
    if (!service) return undefined;
    if (registration) {
      if (registration.service !== service)
        throw new Error(
          "Notes sharing service replacement requires reloading the adapter",
        );
      return service;
    }
    const dispose = service.registerRouter(async (ctx, request, signal) => {
      if (connect() !== service || state.kind !== "committed")
        throw new Error("Local Notes sharing is not active");
      signal?.throwIfAborted();
      const caller = service.describe(ctx);
      const anchor = sessionAnchor(ctx);
      if (
        !caller ||
        !anchor ||
        !sameOwner(exactOwner(caller), exactOwner(state.owner.identity)) ||
        restoreMembership(ctx, caller, anchor).routing.directory !==
          state.owner.routing.directory
      )
        throw new Error("Unverified Notes caller");
      const member = committedMember(state.owner.routing, request);
      try {
        return await route(
          state.owner.routing,
          request,
          state.owner.endpoint.descriptor,
          member.owner.threadId,
          signal,
        );
      } catch (error) {
        if (!(error instanceof EndpointAbsent)) throw error;
        signal?.throwIfAborted();
        return readSavedContext(
          service,
          ctx,
          request,
          state.owner.routing,
          member,
          signal,
        );
      }
    });
    registration = { service, dispose };
    return service;
  };
  connection = connectNotesContextSharing(pi, () => {
    connect();
  });
  connect();
  const announce = (
    identity: Pick<ContextAgentIdentity, "sessionId" | "agentName">,
    parent?: string,
    label?: string,
  ) => {
    pi.sendMessage({
      customType: "pi-herdsman-notes-identity",
      content: `Live Notes identity${label ? ` for Herdsman agent ${JSON.stringify(label)}` : ""} is ${identity.agentName} in family ${identity.sessionId}.${parent ? ` Parent Notes identity is ${parent}.` : ""} Use the exact Notes agent path for notes and history. Live sharing supports writes. Committed local owners remain readable after graceful exit.`,
      display: true,
    });
  };
  const close = async () => {
    const previous = state;
    state = { kind: "inactive", reason: "fresh" };
    if (previous.kind !== "inactive") await previous.owner.endpoint.close();
  };
  const own = async (
    ctx: ExtensionContext,
    routing: FamilyRouting,
    identity: ContextAgentIdentity,
    pending: boolean,
    parent?: ExactOwner,
  ) => {
    const service = connect();
    if (!service) throw new Error("Notes is not active");
    const endpoint = await publishEndpoint({
      routing,
      identity,
      pending,
      execute: async (request, signal, caller) => {
        if (committedMember(routing, caller).owner.threadId !== caller.threadId)
          throw new Error("Notes caller identity mismatch");
        if (connect() !== service)
          throw new Error("Local Notes sharing service changed");
        return service.execute(ctx, request, signal);
      },
      activated: () => {
        if (state.kind !== "pending")
          throw new Error("Notes owner is not pending");
        committedMember(routing, exactOwner(identity));
        announce(identity, parent?.agentName);
        state = { kind: "committed", owner: state.owner };
      },
    });
    const owner = { routing, identity, endpoint };
    state = pending ? { kind: "pending", owner } : { kind: "committed", owner };
  };
  // Notes starts during session_start, potentially after this extension.
  pi.on("resources_discover", async (_event, ctx) => {
    // Herdsman may already have initialized this reserved child in this phase.
    if (state.kind !== "inactive") return;
    state = { kind: "inactive", reason: "unsupported" };
    const identity = connect()?.describe(ctx);
    const anchor = sessionAnchor(ctx);
    if (anchor) {
      if (!identity)
        throw new Error("Notes identity unavailable for continuity");
      const restored = restoreMembership(ctx, identity, anchor);
      await own(ctx, restored.routing, identity, false);
      return;
    }
    const participated = ctx.sessionManager
      .getEntries()
      .some(
        (entry) =>
          (entry.type === "custom_message" &&
            entry.customType === "pi-herdsman-notes-identity") ||
          (entry.type === "custom" &&
            entry.customType === "codex-context-agent"),
      );
    if (
      participated ||
      (identity &&
        (identity.agentName !== canonicalAgentName(identity.threadId) ||
          identity.threadId !== identity.sessionId))
    ) {
      throw new Error(
        "Notes continuity metadata is missing. Unanchored participants cannot be resumed automatically",
      );
    }
    state = { kind: "inactive", reason: "fresh" };
  });
  const offBootstrap = pi.events.on(
    "pi-herdsman:managed-agent-bootstrap",
    (input) => {
      const event = input as Bootstrap;
      if (event?.protocol !== 1) return;
      if (event.phase === "prepare") {
        event.register(PARTICIPANT, async () => {
          if (state.kind === "inactive" && state.reason === "unsupported")
            throw new Error(
              "Local Notes continuity validation failed; cannot delegate",
            );
          const service = connect();
          if (!service?.canCreateChild(event.context)) return undefined;
          const identity = service.describe(event.context);
          if (!identity || identity.storage !== "session")
            throw new Error("Notes sharing requires a native session identity");
          if (state.kind === "pending")
            throw new Error("Pending Notes owner cannot delegate");
          if (state.kind === "inactive") {
            if (
              identity.agentName !== canonicalAgentName(identity.threadId) ||
              identity.threadId !== identity.sessionId
            )
              throw new Error("Local Notes route reattachment is unsupported");
            state = { kind: "inactive", reason: "unsupported" };
            const routing = createMembershipFamily(identity.sessionId);
            const claim = makeClaim(
              event.context,
              routing,
              exactOwner(identity),
              null,
            );
            pi.appendEntry(ANCHOR, anchorFor(routing, claim));
            commitMembership(routing, claim);
            await own(event.context, routing, identity, false);
            announce(identity);
          }
          if (
            state.kind !== "committed" ||
            state.owner.identity.threadId !==
              event.context.sessionManager.getSessionId()
          )
            throw new Error("Local Notes owner changed");
          const routing = state.owner.routing;
          const child = await service.createChild(event.context, {
            threadId: event.reserveChildSessionId(),
            routing,
          });
          return {
            payload: JSON.stringify({
              binding: child.binding,
              parent: exactOwner(identity),
            } satisfies NotesBootstrapPayload),
            async commit() {
              const claim = pendingClaim(routing, child.binding);
              if (
                !claim.parent ||
                !sameOwner(claim.parent, exactOwner(identity))
              )
                throw new Error("Notes child exact parent mismatch");
              if (
                lookup(routing, claim.owner).threadId !== claim.owner.threadId
              )
                throw new Error("Notes child endpoint and claim mismatch");
              await child.adopt();
              commitMembership(routing, claim);
              await activate(routing, claim.owner);
              announce(child.binding, undefined, event.agent);
            },
          };
        });
      } else if (
        event.phase === "initialize" &&
        event.participant?.id === PARTICIPANT
      ) {
        event.accept(async () => {
          if (
            state.kind !== "inactive" ||
            state.reason !== "fresh" ||
            sessionAnchor(event.context)
          )
            throw new Error(
              "Notes owner already initialized or reattachment unsupported",
            );
          const payload: unknown = JSON.parse(event.participant.payload);
          if (
            !payload ||
            typeof payload !== "object" ||
            !("binding" in payload) ||
            !("parent" in payload) ||
            !payload.parent ||
            typeof payload.parent !== "object"
          )
            throw new Error("Invalid Notes bootstrap payload");
          if (
            !payload.binding ||
            typeof payload.binding !== "object" ||
            !("routing" in payload.binding)
          )
            throw new Error("Missing Notes family routing");
          const routing = parseRouting(payload.binding.routing);
          const parent = parseExactOwner(payload.parent);
          if (!sameOwner(committedMember(routing, parent).owner, parent))
            throw new Error("Notes bootstrap exact parent mismatch");
          try {
            const service = connect();
            if (!service)
              throw new Error("Child requires active Notes before bootstrap");
            const identity = await service.bind(event.context, payload.binding);
            if (
              identity.sessionId !== routing.sessionId ||
              identity.threadId !==
                event.context.sessionManager.getSessionId() ||
              identity.agentName !== canonicalAgentName(identity.threadId) ||
              identity.threadId === parent.threadId
            )
              throw new Error("Notes bootstrap identity mismatch");
            const claim = makeClaim(
              event.context,
              routing,
              exactOwner(identity),
              parent,
            );
            pi.appendEntry(ANCHOR, anchorFor(routing, claim));
            await own(event.context, routing, identity, true, parent);
          } catch (error) {
            await close();
            state = { kind: "inactive", reason: "unsupported" };
            throw error;
          }
        });
      }
    },
  );
  pi.on("session_shutdown", async () => {
    offBootstrap();
    try {
      registration?.dispose();
    } finally {
      registration = undefined;
      connection?.dispose();
      connection = undefined;
      await close();
    }
  });
}
