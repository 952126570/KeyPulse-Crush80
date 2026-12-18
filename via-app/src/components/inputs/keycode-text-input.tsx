import React from 'react';
import styled from 'styled-components';
import {parseKeycode, anyKeycodeToString} from '../../utils/advanced-keys';

const NormalInput = styled.input`
  border: none;
  border-bottom: 1px solid var(--bg_control);
  color: var(--color_accent);
  background: var(--bg_menu);
  transition: all 0.4s ease-out;
  font-size: 18px;
  margin-bottom: 25px;
  height: 30px;
  padding: 0 5px;
  &:focus {
    outline: none;
    color: var(--color_accent);
    border-color: var(--color_accent);
  }
  &::placeholder {
    color: var(--bg_control);
  }
`;

const ErrorInput = styled(NormalInput)`
  border-color: #d15e5e;
  color: #d15e5e;
`;

type Props = {
  defaultValue: number;
  onBlur: (newValue: number) => void;
  className?: string;
  basicKeyToByte: Record<string, number>;
  byteToKey: Record<number, string>;
};

type State = {
  currentValue: string;
  currentParsed: number;
  defaultValueAsString: string;
  isError: boolean;
  lastDefault: number;
};

export class KeycodeTextInput extends React.Component<Props, State> {
  constructor(props: Props) {
    super(props);
    const {defaultValue, basicKeyToByte, byteToKey} = props;
    let currentValue = anyKeycodeToString(
      defaultValue,
      basicKeyToByte,
      byteToKey,
    );
    this.state = {
      lastDefault: defaultValue,
      defaultValueAsString: currentValue,
      currentParsed: defaultValue,
      currentValue,
      isError: false,
    };
  }

  // It's usually best to avoid this function, but we're actually using it properly
  // We want to maintain state here for validation purposes.
  // But if we get a new prop, it means our change has made it up to where it matters
  // And we should use it to represent what's actually coming from the kb
  static getDerivedStateFromProps(props: Props, state: State) {
    if (
      state.lastDefault !== props.defaultValue &&
      state.currentParsed !== props.defaultValue
    ) {
      return {
        ...state,
        currentValue: anyKeycodeToString(
          props.defaultValue,
          props.basicKeyToByte,
          props.byteToKey,
        ),
        currentParsed: props.defaultValue,
        lastDefault: props.defaultValue,
      };
    }
    return state;
  }

  handleChange: React.ChangeEventHandler<HTMLInputElement> = (e) => {
    const value = e.target.value;
    this.setState({currentValue: value});
  };

  handleBlur: React.ChangeEventHandler<HTMLInputElement> = (e) => {
    const {onBlur, basicKeyToByte} = this.props;
    const {lastDefault} = this.state;
    const {value} = parseKeycode(e.target.value, basicKeyToByte);
    if (value !== undefined && lastDefault !== value) onBlur(value);
    this.setState({isError: value === undefined});
  };

  render() {
    const {currentValue, isError} = this.state;
    const InputComponent = isError ? ErrorInput : NormalInput;
    return (
      <InputComponent
        type="text"
        placeholder={
          this.props.defaultValue
            ? this.state.defaultValueAsString
            : 'KC_NO, 0xFF, …'
        }
        value={currentValue}
        onChange={this.handleChange}
        onBlur={this.handleBlur}
        className={this.props.className}
      />
    );
  }
}

export default KeycodeTextInput;
