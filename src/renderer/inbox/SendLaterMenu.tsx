import { WordMenu } from "./Menu";
import { TimeMenu } from "./TimeMenu";

export function SendLaterMenu({
  isDisabled,
  onChoose,
}: {
  isDisabled: boolean;
  onChoose: (at: number) => void;
}) {
  return (
    <WordMenu word="Send later" label="Send later" isDisabled={isDisabled}>
      <TimeMenu onChoose={onChoose} />
    </WordMenu>
  );
}
