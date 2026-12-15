param(
    [Parameter(Mandatory = $true)]
    [string]$MsiPath
)

$ErrorActionPreference = 'Stop'
$resolved = (Resolve-Path -LiteralPath $MsiPath).Path

$wi = New-Object -ComObject WindowsInstaller.Installer
$db = $null
$si = $null

try {
    # OpenDatabase(path, 1) opens in read-write transact mode
    $db = $wi.GetType().InvokeMember(
        'OpenDatabase',
        [System.Reflection.BindingFlags]::InvokeMethod,
        $null,
        $wi,
        @($resolved, 1)
    )
    $si = $db.GetType().InvokeMember(
        'SummaryInformation',
        [System.Reflection.BindingFlags]::GetProperty,
        $null,
        $db,
        @(5)
    )

    $summaryValues = @{
        2 = 'Othkkartho.Ptyloom'                  # Title
        3 = 'Ptyloom'                             # Subject / Display Name
        4 = 'Othkkartho'                          # Author / Publisher
        6 = 'SSH, FTP, and DB connection client'  # Comments / Description
    }

    foreach ($entry in $summaryValues.GetEnumerator()) {
        $null = $si.GetType().InvokeMember(
            'Property',
            [System.Reflection.BindingFlags]::SetProperty,
            $null,
            $si,
            @([int]$entry.Key, [string]$entry.Value)
        )
    }

    $null = $si.GetType().InvokeMember(
        'Persist',
        [System.Reflection.BindingFlags]::InvokeMethod,
        $null,
        $si,
        $null
    )
    $null = $db.GetType().InvokeMember(
        'Commit',
        [System.Reflection.BindingFlags]::InvokeMethod,
        $null,
        $db,
        $null
    )
} finally {
    if ($null -ne $si) { [void][System.Runtime.InteropServices.Marshal]::FinalReleaseComObject($si) }
    if ($null -ne $db) { [void][System.Runtime.InteropServices.Marshal]::FinalReleaseComObject($db) }
    if ($null -ne $wi) { [void][System.Runtime.InteropServices.Marshal]::FinalReleaseComObject($wi) }
    [GC]::Collect()
    [GC]::WaitForPendingFinalizers()
}
