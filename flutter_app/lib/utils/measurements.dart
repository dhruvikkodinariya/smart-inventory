class UnitDef {
  final String label;
  final String family;
  final double toBase;
  const UnitDef(this.label, this.family, this.toBase);
}

class MeasurementHelper {
  static const Map<String, UnitDef> units = {
    'pcs': UnitDef('Pieces (pcs)', 'count', 1),
    'dozen': UnitDef('Dozen (12 pcs)', 'count', 12),
    'kg': UnitDef('Kilogram (kg)', 'weight', 1000),
    'g': UnitDef('Gram (g)', 'weight', 1),
    'lb': UnitDef('Pound (lb)', 'weight', 453.59237),
    'L': UnitDef('Litre (L)', 'volume', 1000),
    'ml': UnitDef('Millilitre (ml)', 'volume', 1),
    'pack': UnitDef('Pack', 'pack', 1),
    'box': UnitDef('Box', 'box', 1),
    'bag': UnitDef('Bag / Sack', 'bag', 1),
    'bottle': UnitDef('Bottle', 'bottle', 1),
  };

  static String normalize(String? unit) {
    if (unit == null || unit.trim().isEmpty) return 'pcs';
    final t = unit.trim();
    if (units.containsKey(t)) return t;
    for (final k in units.keys) {
      if (k.toLowerCase() == t.toLowerCase()) return k;
    }
    return 'pcs';
  }

  static List<String> compatibleUnits(String baseUnit) {
    final norm = normalize(baseUnit);
    final fam = units[norm]!.family;
    return units.entries.where((e) => e.value.family == fam).map((e) => e.key).toList();
  }

  static double? convert(double qty, String fromUnit, String toUnit) {
    final f = units[normalize(fromUnit)]!;
    final t = units[normalize(toUnit)]!;
    if (f.family != t.family) return null;
    return ((qty * f.toBase) / t.toBase * 10000).round() / 10000;
  }

  static String fmtQty(double q) {
    final rounded = (q * 1000).round() / 1000;
    if (rounded == rounded.roundToDouble()) return rounded.toInt().toString();
    return rounded.toString();
  }
}
