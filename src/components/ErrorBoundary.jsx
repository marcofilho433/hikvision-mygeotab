import React from 'react';
import { Banner } from '@geotab/zenith';

// Isola falhas de renderização por aba: um erro numa tela não deixa o add-in inteiro em branco.
export class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error) {
    console.error('[Câmeras Hikvision] falha ao exibir a tela', error);
  }

  componentDidUpdate(previous) {
    if (this.state.error && previous.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
    return <Banner type="error" header="Não foi possível exibir esta tela"
      action={{ text: 'Tentar novamente', onClick: () => this.setState({ error: null }) }}>
      {this.state.error.message || String(this.state.error)}. Troque de aba ou clique em Atualizar.
    </Banner>;
  }
}
