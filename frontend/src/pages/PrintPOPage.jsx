import React, { useEffect, useState } from 'react';
import { poService } from '../services/poService';
import '../styles/PrintPO.css';

const formatNumber = (angka) => {
  return new Intl.NumberFormat('en-US', {
    maximumFractionDigits: 0,
  }).format(Math.round(Number(angka || 0)));
};

const formatQty = (qty) => {
  const n = Number(qty || 0);
  if (!Number.isFinite(n)) return '0';
  return parseFloat(n.toFixed(2)).toString();
};

const formatTanggalIndo = (dateInput) => {
  if (!dateInput) return '-';
  const d = new Date(dateInput);
  if (Number.isNaN(d.getTime())) return '-';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
};

const PrintPOPage = ({ poId }) => {
  const [poData, setPoData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    const fetchPO = async () => {
      try {
        setLoading(true);
        const data = await poService.getPOById(poId);
        setPoData(data);

        if (data && (data.status === 'approve' || data.status === 'APPROVED')) {
          setTimeout(() => {
            window.print();
          }, 800);
        }
      } catch (err) {
        setError(err.message || 'Gagal mengambil data PO');
      } finally {
        setLoading(false);
      }
    };

    fetchPO();
  }, [poId]);

  if (loading) {
    return <div style={{ padding: '20px', textAlign: 'center', color: 'white' }}>Memuat data cetak...</div>;
  }

  if (error) {
    return <div style={{ padding: '20px', textAlign: 'center', color: '#ff6b6b' }}>Error: {error}</div>;
  }

  if (!poData) {
    return <div style={{ padding: '20px', textAlign: 'center', color: 'white' }}>Data PO tidak ditemukan.</div>;
  }

  const rawItems = Array.isArray(poData.items) && poData.items.length > 0
    ? poData.items
    : [
        {
          code: poData.code || '',
          description: poData.itemName || '-',
          qty: poData.qty || 0,
          unit: poData.unit || '-',
          unitPrice: poData.hargaDeal || 0,
          total: Number(poData.qty || 0) * Number(poData.hargaDeal || 0),
        },
      ];

  const items = [];
  const printGroupMap = new Map();
  rawItems.forEach((it) => {
    const key = [
      String(it.code || '').trim().toLowerCase(),
      String(it.description || '').trim().toLowerCase(),
      String(it.unit || '').trim().toLowerCase(),
      Number(it.unitPrice || 0),
      Number(it.disc1Percent || 0),
      Number(it.disc2Percent || 0),
    ].join('||');
    if (printGroupMap.has(key)) {
      const target = items[printGroupMap.get(key)];
      target.qty = Number(target.qty || 0) + Number(it.qty || 0);
      target.total = Number(target.total || 0) + Number(it.total || 0);
    } else {
      printGroupMap.set(key, items.length);
      items.push({ ...it });
    }
  });

  const calculatedSubTotal = items.reduce((sum, item) => sum + Number(item.total || 0), 0);
  const subTotal = Number(poData.subTotal || 0) > 0 ? Number(poData.subTotal) : calculatedSubTotal;
  const discountTotal = Number(poData.globalDiscount || 0);
  const taxNominal = Number(poData.taxNominal || 0);
  const grandTotal =
    Number(poData.grandTotal || 0) > 0
      ? Number(poData.grandTotal)
      : Math.max(0, subTotal - discountTotal + taxNominal);

  const poNumberDisplay = poData.poNumber || poData.nomorTransaksi || '-';
  const tanggalDisplay = formatTanggalIndo(poData.tanggal || poData.tanggalPO || poData.createdAt);

  return (
    <div className="printBody">
      <button id="printBtn" onClick={() => window.print()}>
        🖨️ Simpan sebagai PDF / Print
      </button>

      <div className="a4-paper">
        {/* KOP SURAT */}
        <div className="header">
          <div className="logo-section">
            <img
              src="/assets/dives.png"
              alt="DIVES Interior Contractor"
              className="logo-img"
            />
            <div className="company-address">
              <div>Jl. Bulak Rukem Timur 1 No 160</div>
              <div>Telp : 081 8813 134 SURABAYA</div>
            </div>
          </div>

          <div className="header-title-block">
            <div className="company-name">DIVES JAYA PERKASA</div>
            <div className="doc-title">PURCHASE ORDER</div>
          </div>

          <div className="header-spacer" />
        </div>

        {/* INFO SUPPLIER & PO */}
        <div className="info-section">
          <table className="info-table-left">
            <tbody>
              <tr>
                <td className="info-label">Supplier</td>
                <td className="info-colon">:</td>
                <td className="info-value-bold">{poData.supplier?.name || poData.jasa?.nama || '-'}</td>
              </tr>
              <tr>
                <td className="info-label">Up</td>
                <td className="info-colon">:</td>
                <td className="info-value">{poData.supplier?.contactName || poData.jasa?.contactName || ''}</td>
              </tr>
              <tr>
                <td className="info-label">Telp / HP</td>
                <td className="info-colon">:</td>
                <td className="info-value-bold">{poData.supplier?.phone || poData.noTelepon || poData.jasa?.phone || ''}</td>
              </tr>
              <tr>
                <td className="info-label">Alamat</td>
                <td className="info-colon">:</td>
                <td className="info-value-bold">{poData.supplier?.address || poData.jasa?.address || '-'}</td>
              </tr>
            </tbody>
          </table>

          <table className="info-table-right">
            <tbody>
              <tr>
                <td className="info-label-right">No. PO</td>
                <td className="info-colon">:</td>
                <td className="info-value-bold">{poNumberDisplay}</td>
              </tr>
              <tr>
                <td className="info-label-right">Tanggal PO</td>
                <td className="info-colon">:</td>
                <td className="info-value-bold">{tanggalDisplay}</td>
              </tr>
              <tr>
                <td className="info-label-right">Kode PO</td>
                <td className="info-colon">:</td>
                <td className="info-value-bold">{poData.kodePoReferensi || ''}</td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* TABEL BARANG */}
        <table className="poTable">
          <thead>
            <tr>
              <th style={{ width: '5%', textAlign: 'center' }}>No.</th>
              <th style={{ width: '10%', textAlign: 'left' }}>Code</th>
              <th style={{ width: '44%', textAlign: 'left' }}>Description</th>
              <th style={{ width: '14%', textAlign: 'right' }}>Quantity</th>
              <th style={{ width: '13%', textAlign: 'right' }}>Unit Price</th>
              <th style={{ width: '14%', textAlign: 'right' }}>Amount</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item, index) => (
              <tr key={item.id || index}>
                <td className="text-center">{index + 1}</td>
                <td>{item.code || ''}</td>
                <td>{item.description || '-'}</td>
                <td className="text-right">
                  {formatQty(item.qty)} {item.unit || ''}
                </td>
                <td className="text-right">{formatNumber(item.unitPrice)}</td>
                <td className="text-right">{formatNumber(item.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        {/* RINGKASAN TOTAL KANAN BAWAH */}
        <div className="totals-wrapper">
          <table className="totals-table">
            <tbody>
              <tr>
                <td className="totals-label">Sub Total</td>
                <td className="totals-value">{formatNumber(subTotal)}</td>
              </tr>
              <tr>
                <td className="totals-label">Discount</td>
                <td className="totals-value">{formatNumber(discountTotal)}</td>
              </tr>
              {taxNominal > 0 && (
                <tr>
                  <td className="totals-label">PPN / Tax</td>
                  <td className="totals-value">{formatNumber(taxNominal)}</td>
                </tr>
              )}
              <tr>
                <td className="totals-label totals-grand">Total</td>
                <td className="totals-value totals-grand">{formatNumber(grandTotal)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export default PrintPOPage;
