import {VIADefinitionV2, VIADefinitionV3} from '@the-via/reader';
import {useDispatch} from 'react-redux';
import {KeyboardAPI, KeyboardValue} from './keyboard-api';
import {useEffect, useState} from 'react';
import {setTestMatrixEnabled} from 'src/store/settingsSlice';
import {ConnectedDevice, TestKeyState} from 'src/types/types';
import {matrixChanges} from '../device/matrix';

export const useMatrixTest = (
  startTest: boolean,
  api?: KeyboardAPI,
  device?: ConnectedDevice,
  selectedDefinition?: VIADefinitionV2 | VIADefinitionV3,
  onFailure?: () => void,
) => {
  const selectedKeyArr = useState<TestKeyState[]>([]);
  const [, setSelectedKeys] = selectedKeyArr;
  const dispatch = useDispatch();

  useEffect(() => {
    let live = startTest;
    const flat: number[] = [];
    const stopTicking = () => {
      live = false;
    };

    const startTicking = async (
      api: KeyboardAPI,
      protocol: number,
      selectedDefinition: VIADefinitionV2 | VIADefinitionV3,
      prevFlat: number[],
    ) => {
      if (startTest && api && selectedDefinition) {
        const {cols, rows} = selectedDefinition.matrix;
        const bytesPerRow = Math.ceil(cols / 8);
        const rowsPerQuery = Math.floor(28 / bytesPerRow);
        try {
          if (!Number.isFinite(rowsPerQuery) || rowsPerQuery < 1 || rows < 1)
            throw Error('按键矩阵尺寸异常');
          const newFlat: number[] = [];

          for (let offset = 0; offset < rows; offset += rowsPerQuery) {
            if (!live) return;
            const querySize = Math.min(
              rows * bytesPerRow - newFlat.length, // bytes remaining
              bytesPerRow * rowsPerQuery, // max bytes per query
            );
            newFlat.push(
              ...((await api.getKeyboardValue(
                KeyboardValue.SWITCH_MATRIX_STATE,
                protocol >= 12 ? [offset] : [],
                querySize,
                () => live,
              )) as number[]),
            );
          }

          if (!live) return;
          const changes = matrixChanges(prevFlat, newFlat, rows, cols);
          if (changes.length) {
            setSelectedKeys((selected: TestKeyState[]) => {
              const next =
                selected.length === rows * cols
                  ? [...selected]
                  : Array<TestKeyState>(rows * cols).fill(TestKeyState.Initial);
              for (const {index, down} of changes) {
                if (down) next[index] = TestKeyState.KeyDown;
                else if (next[index] === TestKeyState.KeyDown)
                  next[index] = TestKeyState.KeyUp;
              }
              return next;
            });
          }
          if (!live) return;
          await new Promise((resolve) =>
            setTimeout(resolve, 20 + api.backgroundDelay()),
          );
          if (live) {
            startTicking(api, protocol, selectedDefinition, newFlat);
          }
        } catch (e) {
          if (!live) return;
          onFailure?.();
          live = false;
          dispatch(setTestMatrixEnabled(false));
        }
      }
    };

    if (startTest && api && device && selectedDefinition) {
      live = true;
      startTicking(api, device.protocol, selectedDefinition, flat);
    }

    return () => {
      stopTicking();
    };
  }, [startTest, selectedDefinition, api]);

  const downHandler = (evt: KeyboardEvent) => {
    evt.preventDefault();
  };
  const upHandler = (evt: KeyboardEvent) => {
    evt.preventDefault();
  };

  useEffect(() => {
    if (startTest) {
      window.addEventListener('keydown', downHandler);
      window.addEventListener('keyup', upHandler);
    }
    // Remove event listeners on cleanup
    return () => {
      window.removeEventListener('keydown', downHandler);
      window.removeEventListener('keyup', upHandler);
    };
  }, [startTest]);

  return selectedKeyArr;
};
