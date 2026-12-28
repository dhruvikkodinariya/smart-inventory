import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../config/app_config.dart';
import '../models/models.dart';
import '../state/app_state.dart';
import '../utils/measurements.dart';

class SalesScreen extends StatefulWidget {
  const SalesScreen({super.key});

  @override
  State<SalesScreen> createState() => _SalesScreenState();
}

class _SalesScreenState extends State<SalesScreen> {
  List<InventoryItem> _products = [];
  List<SaleRecord> _recentSales = [];
  String? _selectedProductId;
  String _saleUnit = 'pcs';
  final _qtyCtrl = TextEditingController(text: '1');
  bool _loading = true;
  bool _submitting = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _qtyCtrl.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    final api = context.read<AppState>().api;
    try {
      final res = await Future.wait([
        api.request('/api/inventory'),
        api.request('/api/sales'),
      ]);
      final prods = (res[0] as List)
          .map((e) => InventoryItem.fromJson(e as Map<String, dynamic>))
          .where((p) => p.currentStock > 0)
          .toList();
      final sales = (res[1] as List)
          .map((e) => SaleRecord.fromJson(e as Map<String, dynamic>))
          .toList();

      if (mounted) {
        setState(() {
          _products = prods;
          _recentSales = sales;
          if (_selectedProductId == null && prods.isNotEmpty) {
            _selectedProductId = prods.first.id;
            _saleUnit = MeasurementHelper.normalize(prods.first.unit);
          } else if (prods.any((p) => p.id == _selectedProductId)) {
            final cur = prods.firstWhere((p) => p.id == _selectedProductId);
            final compat = MeasurementHelper.compatibleUnits(cur.unit);
            if (!compat.contains(_saleUnit)) _saleUnit = MeasurementHelper.normalize(cur.unit);
          }
        });
      }
    } catch (e) {
      if (mounted) _snack(e.toString(), isError: true);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  void _snack(String msg, {bool isError = false}) {
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text(msg), backgroundColor: isError ? AppConfig.danger : AppConfig.success),
    );
  }

  Future<void> _logSale() async {
    if (_selectedProductId == null) return;
    final qty = double.tryParse(_qtyCtrl.text) ?? 0;
    if (qty <= 0) {
      _snack('Enter a valid quantity > 0', isError: true);
      return;
    }

    setState(() => _submitting = true);
    try {
      await context.read<AppState>().api.request('/api/sales', method: 'POST', body: {
        'productId': _selectedProductId,
        'quantitySold': qty,
        'saleUnit': _saleUnit,
      });
      _snack('Sale logged!');
      _qtyCtrl.text = '1';
      await _load();
    } catch (e) {
      _snack(e.toString(), isError: true);
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final selected = _products.where((p) => p.id == _selectedProductId).firstOrNull;
    final baseUnit = MeasurementHelper.normalize(selected?.unit);
    final compatUnits = MeasurementHelper.compatibleUnits(baseUnit);
    if (!compatUnits.contains(_saleUnit)) _saleUnit = baseUnit;

    final qty = double.tryParse(_qtyCtrl.text) ?? 0;
    final baseDeducted = selected != null ? (MeasurementHelper.convert(qty, _saleUnit, baseUnit) ?? 0) : 0.0;
    final total = selected != null ? selected.unitPrice * baseDeducted : 0.0;

    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          const Text('Log Sale', style: TextStyle(fontSize: 22, fontWeight: FontWeight.bold)),
          const SizedBox(height: 12),
          Container(
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              color: AppConfig.bgCard,
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: Colors.white10),
            ),
            child: _loading
                ? const Center(child: CircularProgressIndicator())
                : Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      DropdownButtonFormField<String>(
                        value: _products.any((p) => p.id == _selectedProductId) ? _selectedProductId : null,
                        isExpanded: true,
                        decoration: const InputDecoration(labelText: 'Select Product', border: OutlineInputBorder()),
                        items: _products
                            .map((p) => DropdownMenuItem(
                                  value: p.id,
                                  child: Text(
                                    '${p.productName} (${MeasurementHelper.fmtQty(p.currentStock)} ${p.unit} · ₹${p.unitPrice.toStringAsFixed(0)}/${p.unit})',
                                    overflow: TextOverflow.ellipsis,
                                  ),
                                ))
                            .toList(),
                        onChanged: (v) => setState(() {
                          _selectedProductId = v;
                          final item = _products.where((p) => p.id == v).firstOrNull;
                          if (item != null) _saleUnit = MeasurementHelper.normalize(item.unit);
                        }),
                      ),
                      const SizedBox(height: 12),
                      Row(
                        children: [
                          Expanded(
                            flex: 2,
                            child: TextField(
                              controller: _qtyCtrl,
                              keyboardType: const TextInputType.numberWithOptions(decimal: true),
                              decoration: const InputDecoration(labelText: 'Quantity Sold', border: OutlineInputBorder()),
                              onChanged: (_) => setState(() {}),
                            ),
                          ),
                          const SizedBox(width: 10),
                          Expanded(
                            child: DropdownButtonFormField<String>(
                              value: _saleUnit,
                              decoration: const InputDecoration(labelText: 'Unit', border: OutlineInputBorder()),
                              items: compatUnits
                                  .map((u) => DropdownMenuItem(value: u, child: Text(u)))
                                  .toList(),
                              onChanged: (v) => setState(() => _saleUnit = v ?? baseUnit),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 10),
                      if (selected != null)
                        Text(
                          'Deducting ${MeasurementHelper.fmtQty(baseDeducted)} $baseUnit @ ₹${selected.unitPrice.toStringAsFixed(2)}/$baseUnit',
                          style: const TextStyle(fontSize: 12, color: AppConfig.textSecondary),
                        ),
                      const SizedBox(height: 8),
                      Text('Total Amount: ₹${total.toStringAsFixed(2)}',
                          style: const TextStyle(fontSize: 16, fontWeight: FontWeight.bold, color: AppConfig.success)),
                      const SizedBox(height: 12),
                      FilledButton.icon(
                        onPressed: _submitting || _products.isEmpty ? null : _logSale,
                        icon: const Icon(Icons.check_circle_outline),
                        label: Text(_submitting ? 'Logging...' : 'Confirm Sale'),
                      ),
                    ],
                  ),
          ),
          const SizedBox(height: 20),
          const Text('Recent Sales', style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
          const SizedBox(height: 8),
          if (_recentSales.isEmpty)
            const Card(child: ListTile(title: Text('No sales recorded yet.')))
          else
            ..._recentSales.take(25).map(
                  (s) => Card(
                    child: ListTile(
                      title: Text(s.productName, style: const TextStyle(fontWeight: FontWeight.w600)),
                      subtitle: Text(
                          '${MeasurementHelper.fmtQty(s.quantitySold)} ${s.saleUnit} · By ${s.soldByName.isEmpty ? 'Team' : s.soldByName}'),
                      trailing: Text('₹${s.totalAmount.toStringAsFixed(0)}',
                          style: const TextStyle(fontWeight: FontWeight.bold, color: AppConfig.success)),
                    ),
                  ),
                ),
        ],
      ),
    );
  }
}
