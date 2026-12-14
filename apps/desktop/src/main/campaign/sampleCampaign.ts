import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ulid } from 'ulid';
import type {
  CampaignPackageInfo,
  CampaignSummary,
  CampaignPackageResult,
  SampleCampaignStatus,
} from '@trifold/api';
import type { LibraryStore } from '../library/LibraryStore';
import { errorMessage, type Logger } from '../log';
import type { CampaignPackager } from './campaignPackage';

/** Where the build puts the sample, inside the bundled resources folder (scripts/build-sample.ts). */
export const SAMPLE_PACKAGE = join('sample', 'greyford.trifold-campaign');

/**
 * The bundled sample campaign (ADR 0016): a `.trifold-campaign` that ships with the app and goes
 * into a Library through the ordinary campaign import. Every Library gets it once, new or
 * existing, and `library.json` remembers that, so a DM who deletes it never sees it come back
 * unasked. Settings › Sample campaign adds it again, or puts it back as shipped.
 *
 * Each Library's copy has ids of its own (`sampleIds`, ADR 0104), so two GMs running the sample
 * on one network serve two campaigns: a player's Trifold that joined one never finds the other.
 * Its campaign id keeps the shipped one's time, which is how this Library knows its copy, and
 * putting it back as shipped keeps that id and every other, so players' claims and joined
 * campaigns still name it. A copy added before keeps the ids it shipped with until it is put back.
 */
export class SampleCampaign {
  constructor(
    readonly path: string,
    private readonly logger: Logger,
  ) {}

  /** False in a build without the sample (a dev checkout that never ran `pnpm build:sample`). */
  get available(): boolean {
    return existsSync(this.path);
  }

  async status(store: LibraryStore, packager: CampaignPackager): Promise<SampleCampaignStatus> {
    if (!this.available) return { available: false, present: false, name: null };
    const info = await packager.inspect(this.path);
    return {
      available: info.problem === null,
      present: (await this.candidates(store, packager, info)).length > 0,
      name: info.manifest?.campaign?.name ?? null,
    };
  }

  /**
   * The campaigns that may be this Library's copy of the sample: the one `library.json` names,
   * or, when it names none (a copy added before it did, or by an older build), every campaign
   * whose id has the shipped one's time. Another Library's copy imported here has that time too.
   */
  private async candidates(
    store: LibraryStore,
    packager: CampaignPackager,
    info: CampaignPackageInfo,
  ): Promise<CampaignSummary[]> {
    const shipped = info.manifest?.campaign?.id;
    if (!shipped) return info.existing ? [info.existing] : [];
    const all = await packager.campaigns();
    const recorded = store.getSettings().sampleCampaign.campaignId;
    if (recorded) return all.filter((c) => c.id === recorded);
    return all.filter((c) => sameTime(c.id, shipped));
  }

  /**
   * This Library's copy of the sample, or null when it has none. Refuses when several campaigns
   * may be it and nothing says which, rather than put back the wrong one.
   */
  private async ours(
    store: LibraryStore,
    packager: CampaignPackager,
    info: CampaignPackageInfo,
  ): Promise<CampaignPackageInfo['existing']> {
    const copies = await this.candidates(store, packager, info);
    if (copies.length > 1) {
      throw new Error(
        `More than one campaign could be the sample (${copies.map((c) => `"${c.name}"`).join(', ')}), so none was replaced. Delete the ones that are not this Library's sample, then try again.`,
      );
    }
    return copies[0] ?? null;
  }

  /**
   * Adds the sample with ids of this Library's own, or puts this Library's copy back as shipped
   * keeping its ids (a copy with the shipped ids gets its own).
   */
  private async place(
    store: LibraryStore,
    packager: CampaignPackager,
    info: CampaignPackageInfo,
    existing: CampaignPackageInfo['existing'],
  ): Promise<CampaignPackageResult> {
    const shipped = info.manifest?.campaign?.id ?? ulid();
    // The shipped id's time and a random tail: this Library's copy, and no other's.
    const campaignId =
      existing && existing.id !== shipped ? existing.id : shipped.slice(0, 10) + ulid().slice(10);
    const result = await packager.importFrom(this.path, existing ? 'replace' : 'new', {
      ids: sampleIds(campaignId, shipped),
      existing,
    });
    await store.updateSettings({
      sampleCampaign: { added: true, campaignId: result.campaign.id },
    });
    return result;
  }

  /**
   * Adds the sample the first time this Library opens with this feature. Never throws: a sample
   * that cannot be added is logged and tried again next open, and never stops the Library opening.
   */
  async seedOnce(store: LibraryStore, packager: CampaignPackager): Promise<void> {
    if (store.getSettings().sampleCampaign.added) return;
    if (!this.available) {
      this.logger.warn(`sample campaign not bundled (${this.path}); skipped`);
      return;
    }
    try {
      const info = await packager.inspect(this.path);
      if (info.problem) throw new Error(info.problem);
      // A Library that already has it (imported by hand) just gets the flag, and the copy's id
      // when only one campaign can be it.
      const copies = await this.candidates(store, packager, info);
      if (copies.length > 0) {
        const campaignId = copies.length === 1 ? copies[0]!.id : undefined;
        await store.updateSettings({ sampleCampaign: { added: true, campaignId } });
      } else await this.place(store, packager, info, null);
      this.logger.info(`sample campaign ${copies.length > 0 ? 'already present' : 'added'}`);
    } catch (err) {
      this.logger.error(`sample campaign not added: ${errorMessage(err)}`);
    }
  }

  /**
   * Settings › Sample campaign: adds it when it is missing, or replaces it with the shipped copy
   * when it is there (`replace` writes a safety backup first).
   */
  async add(store: LibraryStore, packager: CampaignPackager): Promise<CampaignPackageResult> {
    if (!this.available) throw new Error('This build of Trifold has no sample campaign');
    const info = await packager.inspect(this.path);
    if (info.problem) throw new Error(info.problem);
    return this.place(store, packager, info, await this.ours(store, packager, info));
  }
}

/**
 * The ids a Library's copy of the sample has (ADR 0104): `campaignId` for the campaign, and for
 * everything else a ULID with the shipped one's time and a tail drawn from both, so putting the
 * copy back as shipped gives every object the same id again, and another Library's are others.
 */
export function sampleIds(campaignId: string, shippedCampaignId?: string) {
  return (old: string): string => {
    if (old === shippedCampaignId) return campaignId;
    const hash = createHash('sha256').update(`${campaignId}:${old}`).digest();
    let tail = '';
    for (let i = 0; i < 16; i += 1) tail += CROCKFORD[hash[i]! % 32];
    const head = /^[0-9A-HJKMNP-TV-Z]{26}$/.test(old) ? old.slice(0, 10) : '01K0000000';
    return head + tail;
  };
}

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Two ULIDs made in the same millisecond: their first 10 characters, the time, alike. */
function sameTime(a: string, b: string): boolean {
  return a.length === 26 && a.slice(0, 10) === b.slice(0, 10);
}
