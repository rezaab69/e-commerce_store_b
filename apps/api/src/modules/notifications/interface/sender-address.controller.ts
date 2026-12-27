// The store's own sender address in the Admin API (NTF-003, P7.8.4). The key never leaves the
// platform: what is answered is the DNS record with its public half.
import { Controller, Inject } from '@nestjs/common';
import {
  checkSenderAddress,
  getSenderAddress,
  removeSenderAddress,
  type RouteInput,
  type RouteReplyBody,
  setSenderAddress,
} from '@sb/contracts';

import { noteAudit } from '../../../runtime/audit/audit-notes.ts';
import { ContractInput, CurrentStore, Endpoint } from '../../../runtime/http/endpoint.ts';
import { orProblem } from '../../../runtime/http/problem-filter.ts';
import type { StoreContext } from '../../../runtime/tenant/store-context.ts';
import { type SenderDomain, SenderDomains } from '../application/sender-domains.ts';
import { dkimRecord, dmarcRecord } from '../domain/sender-domain.ts';

type SenderBody = RouteReplyBody<typeof setSenderAddress, 200>;

function senderBody(sender: SenderDomain): SenderBody {
  const { address, domain, hasDmarc, lastCheckedAt, problem, status, verifiedAt } = sender;
  return {
    address,
    domain,
    status,
    problem,
    record: dkimRecord(sender),
    advisedRecord: hasDmarc === false ? dmarcRecord(domain) : null,
    verifiedAt: verifiedAt?.toISOString() ?? null,
    lastCheckedAt: lastCheckedAt?.toISOString() ?? null,
  };
}

@Controller()
export class SenderAddressController {
  readonly #senders: SenderDomains;

  constructor(@Inject(SenderDomains) senders: SenderDomains) {
    this.#senders = senders;
  }

  @Endpoint(getSenderAddress)
  async get(): Promise<RouteReplyBody<typeof getSenderAddress, 200>> {
    const sender = await this.#senders.current();
    return { sender: sender === null ? null : senderBody(sender) };
  }

  @Endpoint(setSenderAddress)
  async set(
    @CurrentStore() { storeId }: StoreContext,
    @ContractInput() { body }: RouteInput<typeof setSenderAddress>,
  ): Promise<SenderBody> {
    const sender = orProblem(await this.#senders.set(storeId, body.address));
    noteAudit({ domain: sender.domain });
    return senderBody(sender);
  }

  @Endpoint(checkSenderAddress)
  async check(): Promise<SenderBody> {
    return senderBody(orProblem(await this.#senders.check()));
  }

  @Endpoint(removeSenderAddress)
  async remove(): Promise<void> {
    const removed = await this.#senders.remove();
    if (removed !== null) noteAudit({ domain: removed.domain });
  }
}
