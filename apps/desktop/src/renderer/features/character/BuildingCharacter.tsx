import type { Character } from '@trifold/schema';
import { useCharacterStore } from '../../stores/characterStore';
import { GuidedBuilder } from './builder/GuidedBuilder';
import { GuidedBuilder2014 } from './builder/GuidedBuilder2014';
import { CharacterSaveError } from './CharacterSaveError';
import { PdfImport } from './PdfImport';

type Building = NonNullable<ReturnType<typeof useCharacterStore.getState>['building']>;

/**
 * A character being made (docs/BUILDER.md; ADR 0073): the PDF import or the guided builder for
 * its edition, in place of the page that started it. Cancel puts it away; once the character is
 * made and saved, `onMade` has it: Library › Characters opens it, the player console links it.
 */
export function BuildingCharacter({
  building,
  onMade,
}: {
  building: Building;
  onMade(made: Character): void;
}) {
  const cancelBuilding = useCharacterStore((s) => s.cancelBuilding);
  const createBuilt = useCharacterStore((s) => s.createBuilt);
  const createImported = useCharacterStore((s) => s.createImported);

  if (building.way === 'pdf') {
    return (
      <>
        <CharacterSaveError />
        <PdfImport
          name={building.name}
          initial={building.preview}
          campaign={building.campaign}
          onCancel={cancelBuilding}
          onDone={(preview, name, edition) =>
            void createImported(name, preview, edition).then((made) => made && onMade(made))
          }
        />
      </>
    );
  }
  const Builder = building.edition === '2014' ? GuidedBuilder2014 : GuidedBuilder;
  return (
    <>
      <CharacterSaveError />
      <Builder
        name={building.name}
        campaign={building.campaign}
        onCancel={cancelBuilding}
        onFinish={(sheet, build) =>
          void createBuilt(building.name, sheet, build).then((made) => made && onMade(made))
        }
      />
    </>
  );
}
