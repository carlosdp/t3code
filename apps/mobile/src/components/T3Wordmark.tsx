import type { ColorValue } from "react-native";
import Svg, { Path } from "react-native-svg";
import { withUniwind } from "uniwind";

const ThemedPath = withUniwind(Path);

const OPERATOR_MARK_PATH =
  "M26 4H74A22 22 0 0 1 96 26V74A22 22 0 0 1 74 96H26A22 22 0 0 1 4 74V26A22 22 0 0 1 26 4Z" +
  "M31 15H69A18 18 0 0 1 87 33V43A18 18 0 0 1 69 61H31A18 18 0 0 1 13 43V33A18 18 0 0 1 31 15Z" +
  "M38 26A6 6 0 0 1 44 32V44A6 6 0 0 1 32 44V32A6 6 0 0 1 38 26Z" +
  "M62 26A6 6 0 0 1 68 32V44A6 6 0 0 1 56 44V32A6 6 0 0 1 62 26Z" +
  "M23.5 70H35.5A7.5 7.5 0 0 1 43 77.5A7.5 7.5 0 0 1 35.5 85H23.5A7.5 7.5 0 0 1 16 77.5A7.5 7.5 0 0 1 23.5 70Z" +
  "M54 70A3 3 0 0 1 57 73V82A3 3 0 0 1 51 82V73A3 3 0 0 1 54 70Z" +
  "M64 70A3 3 0 0 1 67 73V82A3 3 0 0 1 61 82V73A3 3 0 0 1 64 70Z" +
  "M74 70A3 3 0 0 1 77 73V82A3 3 0 0 1 71 82V73A3 3 0 0 1 74 70Z" +
  "M84 70A3 3 0 0 1 87 73V82A3 3 0 0 1 81 82V73A3 3 0 0 1 84 70Z";

export function T3Wordmark(props: {
  readonly height: number;
  readonly color?: ColorValue;
  readonly colorClassName?: string;
}) {
  return (
    <Svg accessibilityLabel="Wade" height={props.height} width={props.height} viewBox="0 0 100 100">
      <ThemedPath
        d={OPERATOR_MARK_PATH}
        color={props.color}
        colorClassName={props.colorClassName}
        fill="currentColor"
        fillRule="evenodd"
      />
    </Svg>
  );
}
