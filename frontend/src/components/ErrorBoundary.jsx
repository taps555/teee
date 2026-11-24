import React from 'react';

export class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null, errorInfo: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error('Unhandled React Error:', error, errorInfo);
    this.setState({ errorInfo });
  }

  handleReload = () => {
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div style={{
          minHeight: '100vh',
          backgroundColor: '#0c0b09',
          color: '#f8fafc',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '24px',
          fontFamily: 'Inter, system-ui, sans-serif'
        }}>
          <div style={{
            maxWidth: '680px',
            width: '100%',
            backgroundColor: '#181614',
            border: '1px solid #dc2626',
            borderRadius: '12px',
            padding: '24px 28px',
            boxShadow: '0 10px 25px rgba(0,0,0,0.5)'
          }}>
            <h2 style={{ color: '#ef4444', fontSize: '1.25rem', fontWeight: 'bold', marginBottom: '8px' }}>
              Terjadi Kesalahan pada Aplikasi (React Error)
            </h2>
            <p style={{ color: '#94a3b8', fontSize: '0.875rem', marginBottom: '16px' }}>
              {this.props.fallbackMessage || 'Halaman mengalami kendala saat render. Silakan cek detail error di bawah atau muat ulang halaman.'}
            </p>
            <div style={{
              background: '#090807',
              border: '1px solid #332f2b',
              borderRadius: '8px',
              padding: '12px',
              maxHeight: '260px',
              overflow: 'auto',
              fontSize: '12px',
              fontFamily: 'monospace',
              color: '#f87171',
              whiteSpace: 'pre-wrap',
              marginBottom: '20px'
            }}>
              {this.state.error?.toString()}
              {this.state.errorInfo?.componentStack}
            </div>
            <div style={{ display: 'flex', gap: '12px' }}>
              <button
                type="button"
                onClick={this.handleReload}
                style={{
                  background: '#d4af37',
                  color: '#000',
                  fontWeight: '600',
                  padding: '8px 18px',
                  borderRadius: '6px',
                  border: 'none',
                  cursor: 'pointer'
                }}
              >
                Muat Ulang Halaman
              </button>
              <button
                type="button"
                onClick={() => this.setState({ hasError: false, error: null, errorInfo: null })}
                style={{
                  background: 'transparent',
                  color: '#94a3b8',
                  padding: '8px 18px',
                  borderRadius: '6px',
                  border: '1px solid #475569',
                  cursor: 'pointer'
                }}
              >
                Coba Lagi (Reset Error)
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default ErrorBoundary;
